import { Effect, Schema, Semaphore } from "effect";
import { HttpClientRequest } from "effect/http";
import type { SqlClient } from "effect/sql";
import MailComposer from "nodemailer/lib/mail-composer";

import { Google } from "#connections/google.ts";
import type { GoogleSetup } from "#connections/google-setup.ts";
import {
  EmailFailed,
  type EmailService,
  type Page,
  type Query,
  type Written,
} from "#email/services.ts";
import { attachmentIn } from "./attachments.ts";
import { NotThere } from "./api.ts";
import { askGmail } from "./gmail-api.ts";
import {
  filesIn,
  headerOf,
  htmlOf,
  isShown,
  Message,
  peopleIn,
  textOf,
  toText,
} from "./messages.ts";
import { emailPermissions } from "./permissions.ts";
import { sendEmail } from "./sending.ts";

const atOnce = 8;

const Listed = Schema.Array(Schema.Struct({ id: Schema.String }));
const nextPageToken = Schema.optionalKey(Schema.String);
const Threads = Schema.Struct({ threads: Schema.optionalKey(Listed), nextPageToken });
const Drafts = Schema.Struct({ drafts: Schema.optionalKey(Listed), nextPageToken });
const Thread = Schema.Struct({ messages: Schema.optionalKey(Schema.Array(Message)) });
const Draft = Schema.Struct({ id: Schema.String, message: Message });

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

const pageOf = ({ query, limit, after }: Page) => {
  const q = toQuery(query);

  return {
    maxResults: limit,
    ...(q === "" ? {} : { q }),
    ...(after === undefined ? {} : { pageToken: after }),
  };
};

type Composed = Written & {
  readonly from?: string;
  readonly html?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
};

const composed = ({ to = [], cc = [], bcc = [], ...rest }: Composed) =>
  Effect.promise(() => {
    const email = new MailComposer({ ...rest, to: [...to], cc: [...cc], bcc: [...bcc] }).compile();

    email.keepBcc = true;
    return email.build();
  }).pipe(Effect.map((email) => email.toString("base64url")));

const gone = () => new EmailFailed({ message: "That email isn't there any more." });

export const gmail = Effect.gen(function* () {
  const google = yield* Google;
  const context = yield* Effect.context<Google | GoogleSetup | SqlClient.SqlClient>();

  const places = new Map<string, Semaphore.Semaphore>();

  const placesFor = (account: string) => {
    const made = places.get(account) ?? Semaphore.makeUnsafe(atOnce);

    places.set(account, made);
    return made;
  };

  const ask = <A, I>(
    account: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: Schema.Codec<A, I>,
  ) =>
    placesFor(account).withPermit(
      Effect.provideContext(askGmail(account, request, schema), context),
    );

  const get = <A, I>(
    account: string,
    path: string,
    urlParams: HttpClientRequest.Options.NoUrl["urlParams"],
    schema: Schema.Codec<A, I>,
  ) => ask(account, HttpClientRequest.get(path, { urlParams }), schema);

  const draftAt = (account: string, id: string) =>
    get(account, `drafts/${encodeURIComponent(id)}`, { format: "full" }, Draft);

  const saved = (account: string, { id, message }: typeof Draft.Type) => ({
    id,
    link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#drafts/${message.id}`,
  });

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
    search: Effect.fn("gmail.search")(
      function* (account, page) {
        const { threads = [], nextPageToken: next } = yield* get(
          account,
          "threads",
          pageOf(page),
          Threads,
        );
        const found = yield* Effect.forEach(
          threads,
          ({ id }) =>
            get(
              account,
              `threads/${id}`,
              { format: "metadata", metadataHeaders: ["From", "Subject"] },
              Thread,
            ).pipe(
              Effect.map(({ messages = [] }) => {
                const shown = messages.filter(isShown);
                const latest = shown.at(-1);

                return latest === undefined
                  ? []
                  : [
                      {
                        id,
                        subject: headerOf(latest, "Subject"),
                        from: peopleIn(latest, "From")[0]?.shown ?? "",
                        at: latest.internalDate ?? 0,
                        snippet: toText(latest.snippet ?? ""),
                        messages: shown.length,
                        unread: (latest.labelIds ?? []).includes("UNREAD"),
                      },
                    ];
              }),
              Effect.catchTag("NotThere", () => Effect.succeed([])),
            ),
          { concurrency: "unbounded" },
        );

        return { found: found.flat(), next };
      },
      Effect.catchTag("NotThere", gone),
    ),
    read: Effect.fn("gmail.read")(
      function* (account, thread) {
        const { messages = [] } = yield* get(
          account,
          `threads/${encodeURIComponent(thread)}`,
          { format: "full" },
          Thread,
        );
        const shown = messages.filter(isShown);

        if (shown.length === 0) {
          return yield* new NotThere();
        }
        return shown.map((message) => ({
          id: message.id,
          from: peopleIn(message, "From")[0]?.shown ?? "",
          to: peopleIn(message, "To").map(({ shown }) => shown),
          cc: peopleIn(message, "Cc").map(({ shown }) => shown),
          at: message.internalDate ?? 0,
          subject: headerOf(message, "Subject"),
          text: textOf(message),
          attachments: filesIn(message),
        }));
      },
      Effect.catchTag("NotThere", gone),
    ),
    attachment: (account, id) => {
      const [message = "", part = ""] = id.split("/");

      return Effect.provideContext(attachmentIn(account, message, part), context);
    },
    drafts: Effect.fn("gmail.drafts")(
      function* (account, page) {
        const { drafts = [], nextPageToken: next } = yield* get(
          account,
          "drafts",
          pageOf(page),
          Drafts,
        );
        const found = yield* Effect.forEach(
          drafts,
          ({ id }) =>
            draftAt(account, id).pipe(
              Effect.map(({ message }) => [
                {
                  id,
                  to: peopleIn(message, "To").map(({ address }) => address),
                  subject: headerOf(message, "Subject"),
                  text: textOf(message),
                  at: message.internalDate ?? 0,
                },
              ]),
              Effect.catchTag("NotThere", () => Effect.succeed([])),
            ),
          { concurrency: "unbounded" },
        );

        return { found: found.flat(), next };
      },
      Effect.catchTag("NotThere", gone),
    ),
    createDraft: Effect.fn("gmail.createDraft")(
      function* (account, email, replyTo) {
        const answered =
          replyTo === undefined
            ? undefined
            : yield* get(
                account,
                `messages/${encodeURIComponent(replyTo)}`,
                { format: "metadata", metadataHeaders: ["Message-ID", "References"] },
                Message,
              );
        const inReplyTo = answered === undefined ? "" : headerOf(answered, "Message-ID");
        const references = answered === undefined ? "" : headerOf(answered, "References");
        const raw = yield* composed({
          ...email,
          ...(inReplyTo === ""
            ? {}
            : { inReplyTo, references: `${references} ${inReplyTo}`.trim() }),
        });
        const draft = yield* ask(
          account,
          HttpClientRequest.post("drafts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              message: { raw, ...(answered === undefined ? {} : { threadId: answered.threadId }) },
            }),
          ),
          Draft,
        );

        return saved(account, draft);
      },
      Effect.catchTag("NotThere", gone),
    ),
    updateDraft: Effect.fn("gmail.updateDraft")(
      function* (account, id, { to, cc, bcc, subject, text }) {
        const { message } = yield* draftAt(account, id);

        if (filesIn(message).length > 0) {
          return yield* new EmailFailed({
            message:
              "That draft has files attached, which changing it here would remove. The owner can change it in Gmail.",
          });
        }
        const html = text === undefined ? htmlOf(message) : "";
        const raw = yield* composed({
          from: headerOf(message, "From"),
          to: to ?? [headerOf(message, "To")],
          cc: cc ?? [headerOf(message, "Cc")],
          bcc: bcc ?? [headerOf(message, "Bcc")],
          subject: subject ?? headerOf(message, "Subject"),
          text: text ?? textOf(message),
          ...(html === "" ? {} : { html }),
          inReplyTo: headerOf(message, "In-Reply-To"),
          references: headerOf(message, "References"),
        });
        const draft = yield* ask(
          account,
          HttpClientRequest.put(`drafts/${encodeURIComponent(id)}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ message: { raw, threadId: message.threadId } }),
          ),
          Draft,
        );

        return saved(account, draft);
      },
      Effect.catchTag("NotThere", gone),
    ),
    send: (email, answered) => Effect.provideContext(sendEmail(email, answered), context),
    update: Effect.fn("gmail.update")(
      function* (account, thread, { unread, archived }) {
        yield* ask(
          account,
          HttpClientRequest.post(`threads/${encodeURIComponent(thread)}/modify`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              addLabelIds: [
                ...(unread === true ? ["UNREAD"] : []),
                ...(archived === false ? ["INBOX"] : []),
              ],
              removeLabelIds: [
                ...(unread === false ? ["UNREAD"] : []),
                ...(archived === true ? ["INBOX"] : []),
              ],
            }),
          ),
          Schema.Unknown,
        );
      },
      Effect.catchTag("NotThere", gone),
    ),
  } satisfies EmailService;
});
