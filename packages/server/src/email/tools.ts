import type { CodemodeJsonSchema } from "@earendil-works/pi-codemode";
import { DateTime, Effect, Option, Result, Schema } from "effect";
import type { SqlClient } from "effect/sql";

import { filesPerMessage } from "@lumkin/api";
import { isDay, startOfDay } from "#calendar/times.ts";
import { CallFailed } from "#codemode/run.ts";
import { howToAllow } from "#connections/connectors.ts";
import { ownersZone } from "#settings.ts";
import { ScriptFiles } from "#tools/script-files.ts";
import type { Arguments } from "#tools/tool.ts";
import {
  type Account,
  EmailFailed,
  type EmailService,
  EmailServices,
  type Paged,
  type Permission,
  permissionWords,
} from "./services.ts";

type Connected = Account & { readonly service: EmailService };

const describe = (description: string) => Schema.String.annotate({ description });
const optional = Schema.optionalKey;

const accountsConnected = Effect.gen(function* () {
  const services = yield* EmailServices;
  const each = yield* Effect.forEach(services, (service) =>
    Effect.map(service.accounts, (accounts) =>
      accounts.map((account): Connected => ({ ...account, service })),
    ),
  );

  return each.flat();
});

export const emailAccounts: Effect.Effect<
  ReadonlyArray<Account>,
  never,
  EmailServices
> = accountsConnected;

const failed = (message: string) => new EmailFailed({ message });

const names = (connected: ReadonlyArray<Connected>) =>
  connected.map(({ account }) => account).join(", ") || "none";

const connectedTo = Effect.fnUntraced(function* (account: string) {
  const connected = yield* accountsConnected;
  const found = connected.find((each) => each.account === account);

  return found ?? (yield* failed(`${account} isn't connected. Connected: ${names(connected)}.`));
});

const allowed = ({ account, permissions }: Connected, permission: Permission) =>
  permissions.includes(permission)
    ? Effect.void
    : failed(
        `The owner hasn't let you ${permissionWords[permission]} in ${account}. ${howToAllow}`,
      );

const locate = Effect.fnUntraced(function* (id: string, permission: Permission) {
  const connected = yield* accountsConnected;
  const found = connected.find(({ account }) => id.startsWith(`${account}/`));

  if (found === undefined) {
    return yield* failed(
      `${id} isn't an id from a connected account. Use one that email.search, email.read or email.list_drafts returned. Connected: ${names(connected)}.`,
    );
  }
  yield* allowed(found, permission);

  return { ...found, id: id.slice(found.account.length + 1) };
});

export const idIn = (account: string, id: string) => `${account}/${id}`;

const Next = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

const written = (time: number, zone: string) =>
  DateTime.formatIsoOffset(
    Option.getOrElse(DateTime.setZoneNamed(DateTime.makeUnsafe(time), zone), () =>
      DateTime.makeUnsafe(time),
    ),
  );

const inEach = Effect.fnUntraced(function* <A extends { readonly at: number }>(
  asked: { readonly accounts?: ReadonlyArray<string>; readonly next?: string },
  look: (connected: Connected, after: string | undefined) => Effect.Effect<Paged<A>, EmailFailed>,
) {
  const after =
    asked.next === undefined
      ? undefined
      : yield* Schema.decodeUnknownEffect(Next)(asked.next).pipe(
          Effect.mapError(() => failed("next has to be what the last page returned as next.")),
        );
  const wanted =
    after !== undefined
      ? yield* Effect.forEach(Object.keys(after), connectedTo)
      : asked.accounts !== undefined
        ? yield* Effect.forEach(asked.accounts, connectedTo)
        : yield* accountsConnected;

  if (wanted.length === 0) {
    return yield* failed("No email account is connected.");
  }
  const looked = yield* Effect.forEach(
    wanted,
    (connected) =>
      Effect.map(Effect.result(look(connected, after?.[connected.account])), (result) => ({
        account: connected.account,
        result,
      })),
    { concurrency: "unbounded" },
  );
  const pages = looked.flatMap(({ account, result }) =>
    Result.isSuccess(result) ? [{ account, ...result.success }] : [],
  );
  const problems = looked.flatMap(({ account, result }) =>
    Result.isFailure(result) ? [{ account, message: result.failure.message }] : [],
  );
  const next = Object.fromEntries(
    pages.flatMap((page) => (page.next === undefined ? [] : [[page.account, page.next]])),
  );
  const hidden = pages.reduce((total, page) => total + page.hidden, 0);

  if (pages.length === 0) {
    return yield* failed(problems.map(({ message }) => message).join(" "));
  }

  return {
    found: pages
      .flatMap(({ account, found }) => found.map((each) => ({ account, each })))
      .toSorted((one, other) => other.each.at - one.each.at),
    rest: {
      ...(Object.keys(next).length === 0 ? {} : { next: JSON.stringify(next) }),
      ...(hidden === 0 ? {} : { hidden }),
      ...(problems.length === 0 ? {} : { problems }),
    },
  };
});

const Rest = {
  next: optional(
    describe("There are more. Pass it back, with the same filters, for the next ones"),
  ),
  hidden: optional(
    Schema.Finite.annotate({
      description:
        "How many matches the email service held back as spam, suspicious or confidential",
    }),
  ),
  problems: optional(
    Schema.Array(Schema.Struct({ account: Schema.String, message: Schema.String })).annotate({
      description: "Accounts that couldn't be searched. Say so",
    }),
  ),
};

const paging = {
  accounts: optional(
    Schema.NonEmptyArray(Schema.String).annotate({
      description: "Which accounts to look in. Leave it out for all of them",
    }),
  ),
  limit: optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "How many from each account, 20 unless given",
    }),
  ),
  next: optional(describe("From the last page")),
};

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
  const connected = yield* accountsConnected;
  const [only] = connected;

  if (only === undefined) {
    return yield* failed("No email account is connected.");
  }
  if (from === undefined && connected.length > 1) {
    return yield* failed(`Say which account it's from: ${names(connected)}.`);
  }
  const writing = from === undefined ? only : yield* connectedTo(from);

  yield* allowed(writing, "write_drafts");

  return { account: writing.account, service: writing.service, replyTo: undefined };
});

const usualLimit = 20;

const replyingTo = describe("The id of the message it answers, from read");
const writingIn = describe(
  "The account to write it in. Needed for a new email when there are several: ask the owner if it isn't clear. A reply is always in the account that got the message",
);

export const whose = { reply_to: optional(replyingTo), from: optional(writingIn) };

const addresses = Schema.Array(Schema.String).annotate({ description: "Plain addresses" });
const body = describe("Plain text, not Markdown");

const dayIn = Effect.fnUntraced(function* (day: string | undefined, zone: string) {
  if (day === undefined) {
    return undefined;
  }
  return isDay(day)
    ? yield* Effect.try({
        try: () => startOfDay(day, zone),
        catch: () => failed(`There's no such day as ${day}.`),
      })
    : yield* failed(`Write ${day} as a day, like 2026-12-24.`);
});

const jsonSchema = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" }).schema;

const define = <Input extends Arguments, Output extends Schema.Top, R>(made: {
  readonly name: string;
  readonly readOnly?: boolean;
  readonly description: string;
  readonly input: Input;
  readonly output: Output;
  readonly run: (args: Input["Type"]) => Effect.Effect<Output["Type"], EmailFailed | CallFailed, R>;
}) => ({
  name: made.name,
  readOnly: made.readOnly === true,
  description: made.description,
  inputSchema: jsonSchema(made.input),
  outputSchema: jsonSchema(made.output),
  run: (args: unknown) =>
    Schema.decodeUnknownEffect(made.input, { onExcessProperty: "error" })(args).pipe(
      Effect.mapError(({ message }) => new CallFailed({ message })),
      Effect.flatMap((args) =>
        Effect.mapError(made.run(args), ({ message }) => new CallFailed({ message })),
      ),
    ),
});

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

export type EmailTool = {
  readonly name: string;
  readonly readOnly: boolean;
  readonly description: string;
  readonly inputSchema: CodemodeJsonSchema;
  readonly outputSchema: CodemodeJsonSchema;
  readonly run: (
    args: unknown,
  ) => Effect.Effect<unknown, CallFailed, EmailServices | ScriptFiles | SqlClient.SqlClient>;
};

export const emailTools: ReadonlyArray<EmailTool> = [
  define({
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
        threads: found.map(({ account, each: { at, id, ...thread } }) => ({
          id: idIn(account, id),
          account,
          ...thread,
          date: written(at, zone),
        })),
        ...rest,
      };
    }),
  }),
  define({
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
  }),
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
        files.add(service.attachment(account, id)),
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
        drafts: found.map(({ account, each: { at, id, ...draft } }) => ({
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
