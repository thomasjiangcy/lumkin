import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { render } from "#prompt/sections.ts";
import { codemode, scriptTools } from "#tools/codemode.ts";
import { gmailServer } from "./connections/gmail-server.ts";
import {
  client,
  consent,
  googleSetupAt,
  type Seeded,
  startGoogleApi,
} from "./connections/google-api.ts";
import { startMcpServer } from "./mcp-server.ts";
import { main, NewDatabase, Servers } from "./new-database.ts";

const returnAddress = "http://localhost/connections/google/finish";
const ana = "ana@example.com";
const bo = "bo@example.com";

const received = (account: string, id: string, date: string, more: Partial<Seeded>): Seeded => ({
  user_email: account,
  id,
  thread_id: `thread-${id}`,
  from: "Cy Tan <cy@example.com>",
  to: account,
  subject: id,
  body_text: `About ${id}.`,
  date,
  label_ids: ["INBOX"],
  ...more,
});

const lease = [
  "From: Cy Tan <cy@example.com>",
  "To: ana@example.com",
  "Subject: Lease",
  "Date: Thu, 10 Dec 2026 09:00:00 +0000",
  'Content-Type: multipart/mixed; boundary="edge"',
  "",
  "--edge",
  "Content-Type: text/plain",
  "",
  "Please sign.",
  "--edge",
  'Content-Type: application/pdf; name="lease.pdf"',
  'Content-Disposition: attachment; filename="lease.pdf"',
  "Content-Transfer-Encoding: base64",
  "",
  Buffer.from("%PDF-1.7").toString("base64"),
  "--edge--",
].join("\r\n");

const mail: ReadonlyArray<Seeded> = [
  received(ana, "dinner", "2026-12-20T10:00:00Z", { label_ids: ["INBOX", "UNREAD"] }),
  received(ana, "dinner-reply", "2026-12-22T10:00:00Z", {
    thread_id: "thread-dinner",
    subject: "Re: dinner",
    cc: bo,
  }),
  received(bo, "tickets", "2026-12-21T10:00:00Z", { from: "sales@example.com" }),
  {
    user_email: ana,
    id: "lease",
    thread_id: "thread-lease",
    raw: Buffer.from(lease).toString("base64url"),
    label_ids: ["INBOX"],
  },
];

const signInAs = Effect.fnUntraced(function* (email: string, refused?: RegExp) {
  const { signIn, finish } = yield* Google;

  yield* finish(yield* consent((yield* signIn(returnAddress)).url, email, refused));
});

const withMail = <A, E, R>(test: Effect.Effect<A, E, R>, messages = mail) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress, messages);
    const mcp = yield* startMcpServer(gmailServer(url));

    return yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
      saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
    ).pipe(
      Effect.andThen(test),
      Effect.provide(
        Servers.pipe(
          Layer.provideMerge(
            Layer.fresh(Google.layer).pipe(Layer.provideMerge(googleSetupAt(url, mcp.url))),
          ),
          Layer.provideMerge(NewDatabase),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const ran = (code: string) =>
  codemode
    .run({ code }, { threadId: main, callId: "call_0" })
    .pipe(
      Effect.map((content) =>
        content.map((part) => (part.type === "text" ? part.text : "")).join(""),
      ),
    );

const returned = (code: string) =>
  Effect.map(ran(`return JSON.stringify(await ${code})`), (said) =>
    Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(
      said.replace("[Returned]\n", ""),
    ),
  );

const refusal = (code: string) =>
  Effect.map(Effect.flip(ran(`return await ${code}`)), (error) =>
    error._tag === "ToolFailed"
      ? error.message.replace(/^\[The script failed: Error: (.*)\]$/su, "$1")
      : error._tag,
  );

const Threads = Schema.Struct({
  threads: Schema.Array(Schema.Struct({ id: Schema.String })),
  next: Schema.optionalKey(Schema.String),
});
const Drafted = Schema.Struct({ id: Schema.String, account: Schema.String });

it.live("searches every account at once, newest first, and reads a thread by its id", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* signInAs(bo);

      expect(yield* returned("email.search({})")).toEqual({
        threads: [
          {
            id: "ana@example.com/thread-dinner",
            account: ana,
            subject: "Re: dinner",
            from: "Cy Tan <cy@example.com>",
            date: "2026-12-22T10:00:00.000+00:00",
            snippet: "About dinner-reply.",
            messages: 2,
            unread: false,
          },
          expect.objectContaining({
            id: "bo@example.com/thread-tickets",
            account: bo,
            from: "sales@example.com",
          }),
          expect.objectContaining({ id: "ana@example.com/thread-lease", subject: "Lease" }),
        ],
      });
      expect(yield* returned('email.read({ thread: "ana@example.com/thread-dinner" })')).toEqual({
        account: ana,
        subject: "dinner",
        messages: [
          expect.objectContaining({ id: "ana@example.com/dinner", text: "About dinner." }),
          {
            id: "ana@example.com/dinner-reply",
            from: "Cy Tan <cy@example.com>",
            to: [ana],
            cc: [bo],
            date: "2026-12-22T10:00:00.000+00:00",
            text: "About dinner-reply.",
            attachments: [],
          },
        ],
      });
      expect(
        yield* returned('email.read({ thread: "ana@example.com/thread-lease" })'),
      ).toMatchObject({
        messages: [
          {
            attachments: [
              {
                id: expect.stringMatching(/^ana@example\.com\/lease\/\d+$/),
                name: "lease.pdf",
                type: "application/pdf",
              },
            ],
          },
        ],
      });
    }),
  ),
);

it.live("lists its tools with the connected accounts, once there is one", () =>
  withMail(
    Effect.gen(function* () {
      expect(yield* scriptTools).toEqual([]);
      yield* signInAs(ana);
      yield* signInAs(bo);
      const [section] = yield* scriptTools;
      const listed = section === undefined ? "" : render([section]);

      expect(listed).toContain("email works with these accounts: ana@example.com, bo@example.com.");
      expect(listed.match(/^email\.\w+(?=\(args)/gm)).toEqual([
        "email.search",
        "email.read",
        "email.list_drafts",
        "email.create_draft",
        "email.update_draft",
        "email.update",
      ]);
      expect(listed).not.toMatch(/\n\n|\[key: string\]|9007199254740991/);
    }),
  ),
);

it.live("filters, and pages through what's left in each account", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* signInAs(bo);
      const ids = (code: string) =>
        Effect.map(returned(code), (value) =>
          Schema.decodeUnknownSync(Threads)(value).threads.map(({ id }) => id),
        );

      expect(yield* ids('email.search({ from: "sales@example.com" })')).toEqual([
        "bo@example.com/thread-tickets",
      ]);
      expect(yield* ids('email.search({ accounts: ["bo@example.com"] })')).toEqual([
        "bo@example.com/thread-tickets",
      ]);
      expect(yield* ids("email.search({ has_attachments: true })")).toEqual([
        "ana@example.com/thread-lease",
      ]);
      expect(yield* ids('email.search({ after: "2026-12-21", before: "2026-12-22" })')).toEqual([
        "bo@example.com/thread-tickets",
      ]);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`insert into settings (key, value, changed_at) values ('locale.time_zone', '"Asia/Singapore"', 1)`;

      expect(yield* ids('email.search({ after: "2026-12-22", before: "2026-12-23" })')).toEqual([
        "ana@example.com/thread-dinner",
      ]);
      expect(yield* returned('email.search({ from: "sales@example.com" })')).toMatchObject({
        threads: [{ date: "2026-12-21T18:00:00.000+08:00" }],
      });
      const first = Schema.decodeUnknownSync(Threads)(
        yield* returned("email.search({ limit: 1 })"),
      );
      expect(first.threads.map(({ id }) => id)).toEqual([
        "ana@example.com/thread-dinner",
        "bo@example.com/thread-tickets",
      ]);
      const second = yield* returned(
        `email.search(${JSON.stringify({ limit: 1, next: first.next })})`,
      );
      expect(second).toEqual({
        threads: [expect.objectContaining({ id: "ana@example.com/thread-lease" })],
      });

      expect(yield* refusal('email.search({ after: "last week" })')).toBe(
        "Write last week as a day, like 2026-12-24.",
      );
      expect(yield* refusal('email.search({ accounts: ["cy@example.com"] })')).toBe(
        "cy@example.com isn't connected. Connected: ana@example.com, bo@example.com.",
      );
      expect(yield* refusal('email.search({ query: "from:bo" })')).toContain("query");
      expect(yield* refusal('email.read({ thread: "thread-dinner" })')).toMatch(
        /^thread-dinner isn't an id from a connected account\./,
      );
    }),
  ),
);

it.live(
  "drafts a reply in the account that got the email, and changes only what it's told to",
  () =>
    withMail(
      Effect.gen(function* () {
        expect(yield* refusal('email.create_draft({ to: [], subject: "x", text: "y" })')).toBe(
          "No email account is connected.",
        );
        yield* signInAs(ana);
        yield* signInAs(bo);

        const reply = Schema.decodeUnknownSync(Drafted)(
          yield* returned(
            'email.create_draft({ to: ["cy@example.com"], subject: "Re: dinner", text: "Yes, 7pm.", reply_to: "ana@example.com/dinner-reply" })',
          ),
        );
        expect(reply.account).toBe(ana);
        expect(
          yield* returned('email.read({ thread: "ana@example.com/thread-dinner" })'),
        ).toMatchObject({ messages: [{}, {}] });

        yield* returned(`email.update_draft({ draft: "${reply.id}", text: "Yes, 8pm." })`);
        expect(yield* returned("email.list_drafts({})")).toEqual({
          drafts: [
            {
              id: reply.id,
              account: ana,
              to: ["cy@example.com"],
              subject: "Re: dinner",
              text: "Yes, 8pm.",
              date: expect.any(String),
            },
          ],
        });

        const fresh = '{ to: ["cy@example.com"], subject: "Hello", text: "Hi." }';
        expect(yield* refusal(`email.create_draft(${fresh})`)).toBe(
          "Say which account it's from: ana@example.com, bo@example.com.",
        );
        expect(
          yield* returned(`email.create_draft({ ...${fresh}, from: "bo@example.com" })`),
        ).toMatchObject({ account: bo });
        expect(
          yield* refusal(
            `email.create_draft({ ...${fresh}, from: "bo@example.com", reply_to: "ana@example.com/dinner" })`,
          ),
        ).toBe("That message is in ana@example.com, so the reply has to be too.");
      }),
    ),
);

it.live("won't change a draft that has files attached, because they'd be lost", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const { drafts } = Schema.decodeUnknownSync(Schema.Struct({ drafts: Schema.Array(Drafted) }))(
        yield* returned("email.list_drafts({})"),
      );

      expect(drafts).toHaveLength(1);
      expect(
        yield* refusal(`email.update_draft({ draft: "${drafts[0]?.id}", text: "Signed." })`),
      ).toMatch(/^That draft has files attached/);
    }),
    [
      {
        user_email: ana,
        id: "unsent",
        thread_id: "thread-unsent",
        raw: Buffer.from(lease).toString("base64url"),
        label_ids: ["DRAFT"],
      },
    ],
  ),
);

it.live("marks a thread as read, and moves it in and out of the inbox", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const inInbox = Effect.map(returned("email.search({ in_inbox: true })"), (value) =>
        Schema.decodeUnknownSync(Threads)(value).threads.map(({ id }) => id),
      );
      const update = (change: string) =>
        returned(`email.update({ thread: "ana@example.com/thread-dinner", ${change} })`);

      yield* update("unread: true, archived: true");
      expect(yield* inInbox).toEqual(["ana@example.com/thread-lease"]);
      expect(yield* returned("email.search({ unread: true })")).toMatchObject({
        threads: [{ id: "ana@example.com/thread-dinner", unread: true }],
      });

      yield* update("unread: false, archived: false");
      expect(yield* inInbox).toContain("ana@example.com/thread-dinner");
      expect(yield* returned("email.search({ unread: true })")).toEqual({ threads: [] });
      expect(yield* refusal('email.update({ thread: "ana@example.com/thread-dinner" })')).toBe(
        "Say what to change: unread or archived.",
      );
    }),
  ),
);

it.live("says which account it couldn't look in, and what its owner didn't allow", () =>
  withMail(
    Effect.gen(function* () {
      const notAllowed = expect.stringMatching(/^The owner didn't let Lumkin do that/);
      yield* signInAs(ana, /gmail\.(modify|compose)/);
      yield* signInAs(bo, /gmail/);

      expect(yield* returned("email.search({})")).toMatchObject({
        threads: [{ account: ana }, { account: ana }],
        problems: [{ account: bo, message: notAllowed }],
      });
      expect(
        yield* refusal(
          'email.create_draft({ to: [], subject: "x", text: "y", from: "ana@example.com" })',
        ),
      ).toEqual(notAllowed);
      expect(yield* refusal('email.search({ accounts: ["bo@example.com"] })')).toEqual(notAllowed);
    }),
  ),
);
