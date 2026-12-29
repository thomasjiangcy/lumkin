import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { EmailFailed, type EmailService, type Query, type Written } from "#email/services.ts";
import { howToAllow } from "#connections/connectors.ts";
import { attachmentIn } from "./attachments.ts";
import { mailbox } from "./mailbox.ts";
import { emailPermissions } from "./permissions.ts";
import { sendEmail } from "./sending.ts";
import { McpServers } from "#mcp/servers.ts";

const Strings = Schema.optionalKey(Schema.Array(Schema.String));
const Text = Schema.optionalKey(Schema.String);

const Message = Schema.Struct({
  id: Schema.String,
  subject: Text,
  snippet: Text,
  sender: Text,
  toRecipients: Strings,
  ccRecipients: Strings,
  date: Text,
  plaintextBody: Text,
  labelIds: Strings,
  attachments: Schema.optionalKey(
    Schema.Array(Schema.Struct({ filename: Text, mimeType: Text, partId: Text })),
  ),
  addressDisplayNames: Schema.optionalKey(
    Schema.Array(Schema.Struct({ emailAddress: Schema.String, displayName: Text })),
  ),
});
type Message = typeof Message.Type;

const Omitted = Schema.optionalKey(
  Schema.Struct({
    omittedReasonCounts: Schema.optionalKey(
      Schema.Array(Schema.Struct({ omittedCount: Schema.optionalKey(Schema.Int) })),
    ),
  }),
);

const Threads = Schema.Struct({
  threads: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        messageCount: Schema.optionalKey(Schema.Int),
        messages: Schema.optionalKey(Schema.Array(Message)),
      }),
    ),
  ),
  nextPageToken: Text,
  omittedContent: Omitted,
});

const Thread = Schema.Struct({ messages: Schema.optionalKey(Schema.Array(Message)) });

const Draft = Schema.Struct({
  id: Schema.String,
  messageId: Text,
  toRecipients: Strings,
  subject: Text,
  plaintextBody: Text,
  date: Text,
  viewUrl: Text,
});

const Drafts = Schema.Struct({
  drafts: Schema.optionalKey(Schema.Array(Draft)),
  nextPageToken: Text,
  omittedContent: Omitted,
});

const Anything = Schema.Unknown;

const plainWord = /^[\p{L}\p{N}]+$/u;
const words = (text: string) =>
  (text.match(/"[^"]*"|[^\s"]+/gu) ?? [])
    .map((word) => (plainWord.test(word) || word.startsWith('"') ? word : `"${word}"`))
    .join(" ");

const person = (text: string) => {
  const one = text.trim().replaceAll('"', "");

  return /\s/u.test(one) ? `(${words(one)})` : one;
};

const seconds = (time: number) => Math.floor(time / 1000);

export const toQuery = (query: Query) =>
  [
    query.from === undefined ? "" : `from:${person(query.from)}`,
    query.to === undefined ? "" : `to:${person(query.to)}`,
    query.subject === undefined ? "" : `subject:(${words(query.subject)})`,
    query.text === undefined ? "" : words(query.text),
    query.since === undefined ? "" : `after:${seconds(query.since)}`,
    query.until === undefined ? "" : `before:${seconds(query.until)}`,
    query.unread === undefined ? "" : query.unread ? "is:unread" : "is:read",
    query.inInbox === undefined ? "" : query.inInbox ? "in:inbox" : "-in:inbox",
    query.hasAttachments === undefined
      ? ""
      : query.hasAttachments
        ? "has:attachment"
        : "-has:attachment",
  ]
    .filter((part) => part !== "")
    .join(" ");

const asked = (query: Query) => {
  const text = toQuery(query);

  return text === "" ? {} : { query: text };
};

const timeOf = (date: string | undefined) => {
  const time = Date.parse(date ?? "");

  return Number.isNaN(time) ? 0 : time;
};

const named = ({ addressDisplayNames = [] }: Message, address: string) => {
  const name = addressDisplayNames.find(
    ({ emailAddress }) => emailAddress === address,
  )?.displayName;

  return name === undefined || name === "" ? address : `${name} <${address}>`;
};

const hidden = (omitted: typeof Omitted.Type | undefined) =>
  (omitted?.omittedReasonCounts ?? []).reduce(
    (total, { omittedCount = 0 }) => total + omittedCount,
    0,
  );

const toArguments = ({ to, cc, bcc, subject, text }: Written) => ({
  ...(to === undefined ? {} : { to }),
  ...(cc === undefined ? {} : { cc }),
  ...(bcc === undefined ? {} : { bcc }),
  ...(subject === undefined ? {} : { subject }),
  ...(text === undefined ? {} : { body: text }),
});

const notAllowed = /insufficient.{0,40}scope|PERMISSION_DENIED/isu;

const because = (message: string) =>
  new EmailFailed({
    message: notAllowed.test(message)
      ? `The owner hasn't let you do that in this account. ${howToAllow}`
      : message,
  });

const parsed = (text: string): unknown => JSON.parse(text === "" ? "{}" : text);

export const gmail = Effect.gen(function* () {
  const mcp = yield* McpServers;
  const google = yield* Google;
  const context = yield* Effect.context<Google | GoogleSetup | SqlClient.SqlClient>();

  const ask = Effect.fnUntraced(function* <A, I>(
    account: string,
    tool: string,
    args: Record<string, unknown>,
    schema: Schema.Codec<A, I>,
  ) {
    const server = yield* Effect.provideContext(mailbox(account), context);
    const result = yield* mcp
      .call(server, tool, args)
      .pipe(Effect.mapError(({ message }) => because(message)));
    const said = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");

    if (result.isError === true) {
      return yield* because(said);
    }
    return yield* Effect.try(() => result.structuredContent ?? parsed(said)).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.tapError(() => Effect.logWarning(`Couldn't read what Gmail's ${tool} returned`)),
      Effect.mapError(
        () => new EmailFailed({ message: `Gmail answered ${tool} in a form Lumkin can't read.` }),
      ),
    );
  });

  const saved = ({ id, viewUrl }: typeof Draft.Type) => ({ id, link: viewUrl });

  return {
    accounts: Effect.flatMap(
      google.accounts,
      Effect.forEach((account) =>
        Effect.map(google.scopes(account), (scopes) => ({
          account,
          permissions: emailPermissions(scopes),
        })),
      ),
    ).pipe(Effect.orDie),
    search: Effect.fn("gmail.search")(function* (account, { query, limit, after }) {
      const {
        threads = [],
        nextPageToken,
        omittedContent,
      } = yield* ask(
        account,
        "search_threads",
        {
          ...asked(query),
          pageSize: limit,
          view: "THREAD_VIEW_SUMMARY",
          ...(after === undefined ? {} : { pageToken: after }),
        },
        Threads,
      );

      return {
        found: threads.flatMap(({ id, messageCount, messages = [] }) => {
          const latest = messages.at(-1);

          return latest === undefined
            ? []
            : [
                {
                  id,
                  subject: latest.subject ?? "",
                  from: named(latest, latest.sender ?? ""),
                  at: timeOf(latest.date),
                  snippet: latest.snippet ?? "",
                  messages: messageCount ?? messages.length,
                  unread: (latest.labelIds ?? []).includes("UNREAD"),
                },
              ];
        }),
        next: nextPageToken,
        hidden: hidden(omittedContent),
      };
    }),
    read: Effect.fn("gmail.read")(function* (account, thread) {
      const { messages = [] } = yield* ask(
        account,
        "get_thread",
        { threadId: thread, messageFormat: "PLAIN_TEXT" },
        Thread,
      );

      return messages.map((message) => ({
        id: message.id,
        from: named(message, message.sender ?? ""),
        to: (message.toRecipients ?? []).map((address) => named(message, address)),
        cc: (message.ccRecipients ?? []).map((address) => named(message, address)),
        at: timeOf(message.date),
        subject: message.subject ?? "",
        text: message.plaintextBody ?? "",
        attachments: (message.attachments ?? []).flatMap(({ filename, mimeType, partId }) =>
          partId === undefined
            ? []
            : [{ id: `${message.id}/${partId}`, name: filename ?? "", type: mimeType ?? "" }],
        ),
      }));
    }),
    attachment: (account, id) => {
      const [message = "", part = ""] = id.split("/");

      return Effect.provideContext(attachmentIn(account, message, part), context);
    },
    drafts: Effect.fn("gmail.drafts")(function* (account, { query, limit, after }) {
      const {
        drafts = [],
        nextPageToken,
        omittedContent,
      } = yield* ask(
        account,
        "list_drafts",
        {
          ...asked(query),
          pageSize: limit,
          view: "DRAFT_VIEW_FULL",
          ...(after === undefined ? {} : { pageToken: after }),
        },
        Drafts,
      );

      return {
        found: drafts.map(({ id, toRecipients, subject, plaintextBody, date }) => ({
          id,
          to: toRecipients ?? [],
          subject: subject ?? "",
          text: plaintextBody ?? "",
          at: timeOf(date),
        })),
        next: nextPageToken,
        hidden: hidden(omittedContent),
      };
    }),
    createDraft: Effect.fn("gmail.createDraft")((account, written, replyTo) =>
      ask(
        account,
        "create_draft",
        {
          ...toArguments(written),
          ...(replyTo === undefined ? {} : { replyToMessageId: replyTo }),
        },
        Draft,
      ).pipe(Effect.map(saved)),
    ),
    updateDraft: Effect.fn("gmail.updateDraft")(function* (account, draft, written) {
      const { messageId = "" } = yield* ask(
        account,
        "get_draft",
        { draftId: draft, messageFormat: "MINIMAL" },
        Draft,
      );
      const { attachments = [] } = yield* ask(
        account,
        "get_message",
        { messageId, messageFormat: "PLAIN_TEXT" },
        Message,
      );

      if (attachments.length > 0) {
        return yield* new EmailFailed({
          message:
            "That draft has files attached, which changing it here would remove. The owner can change it in Gmail.",
        });
      }
      return saved(
        yield* ask(account, "update_draft", { draftId: draft, ...toArguments(written) }, Draft),
      );
    }),
    send: (email, answered) => Effect.provideContext(sendEmail(email, answered), context),
    update: Effect.fn("gmail.update")(function* (account, thread, { unread, archived }) {
      const adding = [
        ...(unread === true ? ["UNREAD"] : []),
        ...(archived === false ? ["INBOX"] : []),
      ];
      const removing = [
        ...(unread === false ? ["UNREAD"] : []),
        ...(archived === true ? ["INBOX"] : []),
      ];

      if (adding.length > 0) {
        yield* ask(account, "label_thread", { threadId: thread, labelIds: adding }, Anything);
      }
      if (removing.length > 0) {
        yield* ask(account, "unlabel_thread", { threadId: thread, labelIds: removing }, Anything);
      }
    }),
  } satisfies EmailService;
});
