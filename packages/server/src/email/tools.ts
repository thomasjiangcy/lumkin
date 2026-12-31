import { Effect, Schema, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import { filesPerMessage } from "@lumkin/api";
import { define, type DefinedTool, describe, optional } from "#codemode/define.ts";
import { CallFailed } from "#codemode/run.ts";
import {
  accountsWith,
  dayIn,
  idIn,
  paging,
  Rest,
  usualLimit,
  written,
} from "#connections/accounts.ts";
import { ownersZone } from "#settings.ts";
import { ScriptFiles } from "#tools/script-files.ts";
import { type Account, EmailServices, permissionWords } from "./services.ts";

const { connected, names, connectedTo, allowed, locate, inEach } = accountsWith({
  services: EmailServices,
  permissionWords,
  noneConnected: "No email account is connected.",
  idsFrom: "email.search, email.read or email.list_drafts",
});

export const emailAccounts: Effect.Effect<ReadonlyArray<Account>, never, EmailServices> = connected;

const failed = (message: string) => new CallFailed({ message });

const newestFirst = <A extends { readonly each: { readonly at: number } }>(
  found: ReadonlyArray<A>,
) => found.toSorted((one, other) => other.each.at - one.each.at);

export const writingFrom = Effect.fnUntraced(function* ({
  reply_to,
  from,
}: {
  readonly reply_to?: string;
  readonly from?: string;
}) {
  if (reply_to !== undefined) {
    const { account, service, id } = yield* locate(reply_to, "write_drafts");

    return from !== undefined && from !== account
      ? yield* failed(`That message is in ${account}, so the reply has to be too.`)
      : { account, service, replyTo: id };
  }
  const all = yield* connected;
  const [only] = all;

  if (only === undefined) {
    return yield* failed("No email account is connected.");
  }
  if (from === undefined && all.length > 1) {
    return yield* failed(`Say which account it's from: ${names(all)}.`);
  }
  const writing = from === undefined ? only : yield* connectedTo(from);

  yield* allowed(writing, "write_drafts");

  return { account: writing.account, service: writing.service, replyTo: undefined };
});

const replyingTo = describe("The id of the message it answers, from read");
const writingIn = describe(
  "The account to write it in. Needed for a new email when there are several: ask the owner if it isn't clear. A reply is always in the account that got the message",
);

export const whose = { reply_to: optional(replyingTo), from: optional(writingIn) };

const addresses = Schema.Array(Schema.String).annotate({ description: "Plain addresses" });
const body = describe("Plain text, not Markdown");

const Saved = Schema.Struct({
  id: Schema.String,
  account: Schema.String,
  link: optional(describe("Opens it in their email")),
});

const saved = (account: string, { id, link }: { id: string; link: string | undefined }) => ({
  id: idIn(account, id),
  account,
  ...(link === undefined ? {} : { link }),
});

export type EmailTool = DefinedTool<EmailServices | ScriptFiles | SqlClient.SqlClient>;

export const searchEmail = define({
  name: "search",
  readOnly: true,
  description:
    "Finds email threads that match every filter, newest first, in all accounts at once. Shows each thread's latest message. Drafts, spam and trash are left out.",
  input: Schema.Struct({
    from: optional(describe("A name or address")),
    to: optional(describe("A name or address")),
    subject: optional(describe("Words in the subject")),
    text: optional(describe('Words anywhere in it. Put an exact phrase in "quotes"')),
    after: optional(describe("From this day on, like 2026-12-24")),
    before: optional(describe("Before this day")),
    unread: optional(Schema.Boolean),
    in_inbox: optional(Schema.Boolean),
    has_attachments: optional(Schema.Boolean),
    ...paging,
  }),
  output: Schema.Struct({
    threads: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        account: Schema.String,
        subject: Schema.String,
        from: Schema.String,
        date: Schema.String,
        snippet: Schema.String,
        messages: Schema.Finite.annotate({ description: "How many are in the thread" }),
        unread: Schema.Boolean,
      }),
    ),
    ...Rest,
  }),
  run: Effect.fn("email.search")(function* (args) {
    const zone = yield* Effect.orDie(ownersZone);
    const query = {
      from: args.from,
      to: args.to,
      subject: args.subject,
      text: args.text,
      since: yield* dayIn(args.after, zone),
      until: yield* dayIn(args.before, zone),
      unread: args.unread,
      inInbox: args.in_inbox,
      hasAttachments: args.has_attachments,
    };
    const { found, rest } = yield* inEach(args, (connected, after) =>
      Effect.andThen(
        allowed(connected, "read_email"),
        connected.service.search(connected.account, {
          query,
          limit: args.limit ?? usualLimit,
          after,
        }),
      ),
    );

    return {
      threads: newestFirst(found).map(({ account, each: { at, id, ...thread } }) => ({
        id: idIn(account, id),
        account,
        ...thread,
        date: written(at, zone),
      })),
      ...rest,
    };
  }),
});

export const readEmail = define({
  name: "read",
  readOnly: true,
  description: "Reads every message in a thread, oldest first. Drafts are left out.",
  input: Schema.Struct({ thread: describe("Its id, from search") }),
  output: Schema.Struct({
    account: Schema.String,
    subject: Schema.String,
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        from: Schema.String,
        to: Schema.Array(Schema.String),
        cc: Schema.Array(Schema.String),
        date: Schema.String,
        text: Schema.String,
        attachments: Schema.Array(
          Schema.Struct({ id: Schema.String, name: Schema.String, type: Schema.String }),
        ),
      }),
    ),
  }),
  run: Effect.fn("email.read")(function* ({ thread }) {
    const { account, service, id } = yield* locate(thread, "read_email");
    const zone = yield* Effect.orDie(ownersZone);
    const messages = yield* service.read(account, id);

    return {
      account,
      subject: messages[0]?.subject ?? "",
      messages: messages.map((message) => ({
        id: idIn(account, message.id),
        from: message.from,
        to: message.to,
        cc: message.cc,
        date: written(message.at, zone),
        text: message.text,
        attachments: message.attachments.map((attachment) => ({
          ...attachment,
          id: idIn(account, attachment.id),
        })),
      })),
    };
  }),
});

export const emailTools: ReadonlyArray<EmailTool> = [
  searchEmail,
  readEmail,
  define({
    name: "fetch_attachments",
    readOnly: true,
    description:
      "Gets attachments: saves them in the workspace, and shows them to you with the script's result.",
    input: Schema.Struct({
      attachments: Schema.NonEmptyArray(Schema.String)
        .check(Schema.isMaxLength(filesPerMessage))
        .annotate({ description: "Their ids, from read" }),
    }),
    output: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        path: optional(Schema.String),
        problem: optional(describe("Why it isn't in the workspace")),
      }),
    ),
    run: Effect.fn("email.fetchAttachments")(function* ({ attachments }) {
      const files = yield* ScriptFiles;
      const found = yield* Effect.forEach(attachments, (id) => locate(id, "read_email"));

      return yield* Effect.forEach(found, ({ account, service, id }) =>
        files.add(
          Effect.map(service.attachment(account, id), ({ contents, ...file }) => ({
            ...file,
            contents: Stream.succeed(contents),
          })),
        ),
      );
    }),
  }),
  define({
    name: "list_drafts",
    readOnly: true,
    description: "Finds emails that were written but not sent, newest first, in all accounts.",
    input: Schema.Struct({
      text: optional(describe("Words anywhere in it")),
      ...paging,
    }),
    output: Schema.Struct({
      drafts: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          account: Schema.String,
          to: Schema.Array(Schema.String),
          subject: Schema.String,
          text: Schema.String,
          date: Schema.String,
        }),
      ),
      ...Rest,
    }),
    run: Effect.fn("email.listDrafts")(function* (args) {
      const zone = yield* Effect.orDie(ownersZone);
      const { found, rest } = yield* inEach(args, (connected, after) =>
        Effect.andThen(
          allowed(
            connected,
            connected.permissions.includes("write_drafts") ? "write_drafts" : "read_email",
          ),
          connected.service.drafts(connected.account, {
            query: { text: args.text },
            limit: args.limit ?? usualLimit,
            after,
          }),
        ),
      );

      return {
        drafts: newestFirst(found).map(({ account, each: { at, id, ...draft } }) => ({
          id: idIn(account, id),
          account,
          ...draft,
          date: written(at, zone),
        })),
        ...rest,
      };
    }),
  }),
  define({
    name: "create_draft",
    description:
      "Saves a draft in the owner's own email app, for them to check and send there. It sends nothing. For a reply, give reply_to and the same subject.",
    input: Schema.Struct({
      to: addresses,
      cc: optional(addresses),
      bcc: optional(addresses),
      subject: Schema.String,
      text: body,
      ...whose,
    }),
    output: Saved,
    run: Effect.fn("email.createDraft")(function* ({ to, cc, bcc, subject, text, ...from }) {
      const { account, service, replyTo } = yield* writingFrom(from);

      return saved(
        account,
        yield* service.createDraft(account, { to, cc, bcc, subject, text }, replyTo),
      );
    }),
  }),
  define({
    name: "update_draft",
    description: "Changes a draft. What you leave out stays as it was.",
    input: Schema.Struct({
      draft: describe("Its id, from create_draft or list_drafts"),
      to: optional(addresses),
      cc: optional(addresses),
      bcc: optional(addresses),
      subject: optional(Schema.String),
      text: optional(body),
    }),
    output: Saved,
    run: Effect.fn("email.updateDraft")(function* ({ draft, ...email }) {
      const { account, service, id } = yield* locate(draft, "write_drafts");

      return saved(account, yield* service.updateDraft(account, id, email));
    }),
  }),
  define({
    name: "update",
    description: "Marks a thread as read or unread, or moves it in or out of the inbox.",
    input: Schema.Struct({
      thread: describe("Its id, from search"),
      unread: optional(Schema.Boolean),
      archived: optional(Schema.Boolean),
    }),
    output: Schema.Struct({}),
    run: Effect.fn("email.update")(function* ({ thread, unread, archived }) {
      if (unread === undefined && archived === undefined) {
        return yield* failed("Say what to change: unread or archived.");
      }
      const { account, service, id } = yield* locate(thread, "organize_email");

      yield* service.update(account, id, { unread, archived });

      return {};
    }),
  }),
];
