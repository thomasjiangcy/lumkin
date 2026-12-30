import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema, Stream } from "effect";
import { HttpClientRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { howToAllow } from "#connections/connectors.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { askGmail } from "#google/gmail-api.ts";
import { render } from "#prompt/sections.ts";
import { codemode, scriptTools } from "#tools/codemode.ts";
import { Environment } from "#environment/environment.ts";
import {
  client,
  consent,
  googleSetupAt,
  type Seeded,
  startGoogleApi,
} from "./connections/google-api.ts";
import { main, ForScripts, NewDatabase, Servers } from "./new-database.ts";
import { startThings } from "./nooks/publishing-things.ts";

const inChat = { readOnly: false, changes: "asked-for" } as const;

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

type File = readonly [name: string, type: string, contents: Uint8Array | string];

const emailWith = (files: ReadonlyArray<File>) =>
  Buffer.from(
    [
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
      ...files.flatMap(([name, type, contents]) => [
        "--edge",
        `Content-Type: ${type}; name="${name}"`,
        `Content-Disposition: attachment; filename="${name}"`,
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from(contents).toString("base64"),
      ]),
      "--edge--",
    ].join("\r\n"),
  ).toString("base64url");

const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), randomBytes(200_000)]);
const lease = emailWith([["lease.pdf", "application/octet-stream", pdf]]);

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
    raw: lease,
    label_ids: ["INBOX"],
  },
];

const signInAs = Effect.fnUntraced(function* (email: string, refused?: RegExp) {
  const { signIn, finish } = yield* Google;

  yield* finish(yield* consent((yield* signIn(returnAddress)).url, email, refused && { refused }));
});

const withMail = <A, E, R>(test: Effect.Effect<A, E, R>, messages = mail) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress, messages);

    return yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
      saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
    ).pipe(
      Effect.andThen(test),
      Effect.provide(
        Layer.merge(Servers, ForScripts).pipe(
          Layer.provideMerge(
            Layer.fresh(Google.layer).pipe(Layer.provideMerge(googleSetupAt(url))),
          ),
          Layer.provideMerge(NewDatabase),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const ran = (code: string) =>
  codemode(inChat)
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
                type: "application/octet-stream",
              },
            ],
          },
        ],
      });
    }),
  ),
);

it.live("reads email that's only a web page, and leaves out what the owner deleted", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);

      expect(yield* returned("email.search({})")).toMatchObject({
        threads: [{ subject: "flight", messages: 1 }],
      });
      expect(
        yield* returned('email.read({ thread: "ana@example.com/thread-flight" })'),
      ).toMatchObject({
        messages: [
          {
            from: "Tan, Cy <cy@example.com>",
            to: ["Ana <ana@example.com>", bo],
            text: "Soon\n\nYour flight\n\nLeaves at 7pm & boards at gate 4.\n\nCheck in [https://example.com/check-in]",
          },
        ],
      });
      expect(yield* refusal('email.read({ thread: "ana@example.com/thread-binned" })')).toBe(
        "That email isn't there any more.",
      );
      expect(yield* refusal('email.read({ thread: "ana@example.com/nothing" })')).toBe(
        "That email isn't there any more.",
      );
    }),
    [
      {
        user_email: ana,
        id: "flight",
        thread_id: "thread-flight",
        from: '"Tan, Cy" <cy@example.com>',
        to: `Ana <${ana}>, ${bo}`,
        subject: "flight",
        body_html:
          '<style>p { color: red }</style><div>Soon&zwnj;&nbsp;&#847;&shy;&zwnj;&nbsp;&#847;&shy;&zwnj;&nbsp;</div><h1>Your flight</h1><p>Leaves at <b>7pm</b> &amp; boards at gate 4.</p><img src="https://example.com/seen.gif"><a href="https://example.com/check-in">Check in</a>',
        date: "2026-12-20T10:00:00Z",
        label_ids: ["INBOX"],
      },
      received(ana, "deleted", "2026-12-21T10:00:00Z", {
        thread_id: "thread-flight",
        label_ids: ["TRASH"],
      }),
      received(ana, "binned", "2026-12-21T10:00:00Z", { label_ids: ["TRASH"] }),
    ],
  ),
);

it.live("keeps the rest of a draft as it was, and a reply with what it answers", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const Kept = Schema.Struct({
        message: Schema.Struct({
          threadId: Schema.String,
          payload: Schema.Struct({
            headers: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
          }),
        }),
      });
      const kept = (draft: string) =>
        askGmail(ana, HttpClientRequest.get(`drafts/${draft.split("/")[1]}`), Kept).pipe(
          Effect.map(({ message: { threadId, payload } }) => ({
            threadId,
            ...Object.fromEntries(payload.headers.map(({ name, value }) => [name, value])),
          })),
        );
      const { id } = Schema.decodeUnknownSync(Drafted)(
        yield* returned(
          'email.create_draft({ to: ["Cy Tan <cy@example.com>"], bcc: ["dee@example.com"], subject: "Re: lunch\\r\\nCc: eve@example.com", text: "Yes.", reply_to: "ana@example.com/lunch" })',
        ),
      );
      const before = yield* kept(id);

      expect(before).toMatchObject({
        threadId: "thread-lunch",
        To: "Cy Tan <cy@example.com>",
        Bcc: "dee@example.com",
        Subject: "Re: lunch Cc: eve@example.com",
        "In-Reply-To": "<lunch@example.com>",
        References: "<lunch@example.com>",
      });
      expect(before).not.toHaveProperty("Cc");

      yield* returned(`email.update_draft({ draft: "${id}", subject: "Re: lunch" })`);
      expect(yield* kept(id)).toMatchObject({
        threadId: "thread-lunch",
        To: "Cy Tan <cy@example.com>",
        Bcc: "dee@example.com",
        Subject: "Re: lunch",
        "In-Reply-To": "<lunch@example.com>",
      });
      expect(yield* returned("email.list_drafts({})")).toMatchObject({
        drafts: [{ text: "Yes." }],
      });
    }),
    [received(ana, "lunch", "2026-12-20T10:00:00Z", { message_id: "<lunch@example.com>" })],
  ),
);

const busyGmail = (refusals: ReadonlyArray<number>) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly url: string; readonly close: () => void }>((started) => {
          const left = [...refusals];
          const http = createServer((_, response) => {
            const status = left.shift() ?? 200;

            response.writeHead(status, { "content-type": "application/json" });
            response.end(
              JSON.stringify(
                status === 200
                  ? { labels: ["INBOX"] }
                  : { error: { message: "Slow down.", errors: [{ reason: "rateLimitExceeded" }] } },
              ),
            );
          });

          http.listen(0, "127.0.0.1", () => {
            const address = http.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;

            started({ url: `http://127.0.0.1:${port}`, close: () => http.close() });
          });
        }),
    ),
    ({ close }) => Effect.sync(close),
  );

it.live("waits and tries again when Gmail says it's asking too much at once", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const { url } = yield* busyGmail([403, 429]);
      const asked = askGmail(
        ana,
        HttpClientRequest.post("labels"),
        Schema.Struct({ labels: Schema.Array(Schema.String) }),
      ).pipe(
        Effect.updateService(GoogleSetup, (setup) => ({
          ...setup,
          urls: { ...setup.urls, mail: url },
        })),
      );

      expect(yield* asked).toEqual({ labels: ["INBOX"] });
    }),
  ),
);

it.live("lists its tools with the connected accounts, once there is one", () =>
  withMail(
    Effect.gen(function* () {
      expect(yield* scriptTools(inChat)).toEqual([]);
      yield* signInAs(ana);
      yield* signInAs(bo, /gmail/);
      expect(
        yield* scriptTools({ ...inChat, group: { provider: "telegram", externalId: "-100" } }),
      ).toEqual([]);
      const [section] = yield* scriptTools(inChat);
      const listed = section === undefined ? "" : render([section]);

      expect(listed).toContain(
        "email works with these accounts, for what's in brackets: ana@example.com (read email, write drafts, archive email and mark it as read); bo@example.com (nothing allowed yet).",
      );
      expect(listed.match(/^email\.\w+(?=\(args)/gm)).toEqual([
        "email.search",
        "email.read",
        "email.fetch_attachments",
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

const attachmentsOf = (thread: string) =>
  `(await email.read({ thread: "${thread}" })).messages.flatMap(({ attachments }) => attachments.map(({ id }) => id))`;

const withFiles = (files: ReadonlyArray<File>): ReadonlyArray<Seeded> => [
  {
    user_email: ana,
    id: "papers",
    thread_id: "thread-papers",
    raw: emailWith(files),
    label_ids: ["INBOX"],
  },
];

it.live("puts attachments in the workspace, and gives them to the model with the result", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const environment = yield* Environment;
      const inWorkspace = (path: string) =>
        environment.readFile(path).pipe(
          Stream.runCollect,
          Effect.map((chunks) => Buffer.concat(chunks)),
        );
      const [said, aboutLease, leaseFile, aboutCosts, costsFile, ...rest] = yield* codemode(
        inChat,
      ).run(
        {
          code: `const attachments = ${attachmentsOf("ana@example.com/thread-papers")};
            return JSON.stringify(await email.fetch_attachments({ attachments }));`,
        },
        { threadId: main, callId: "call_0" },
      );
      const [first, second] = Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Array(Schema.Struct({ path: Schema.String }))),
      )(said?.type === "text" ? said.text.replace("[Returned]\n", "") : "");

      expect(rest).toEqual([]);
      expect(leaseFile).toMatchObject({
        type: "file",
        name: "lease.pdf",
        mediaType: "application/pdf",
        size: pdf.length,
      });
      expect(costsFile).toMatchObject({ name: "costs.csv", mediaType: "text/csv", size: 10 });
      expect(aboutLease).toEqual({ type: "text", text: `"lease.pdf": It's at ${first?.path}.` });
      expect(aboutCosts).toEqual({ type: "text", text: `"costs.csv": It's at ${second?.path}.` });
      expect((yield* inWorkspace(first?.path ?? "")).equals(pdf)).toBe(true);
      expect((yield* inWorkspace(second?.path ?? "")).toString()).toBe("rent,1200\n");
    }),
    withFiles([
      ["lease.pdf", "application/octet-stream", pdf],
      ["costs.csv", "text/csv", "rent,1200\n"],
    ]),
  ),
);

it.live("gets no more files in one script than a message can hold", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const all = attachmentsOf("ana@example.com/thread-papers");

      expect(yield* refusal(`email.fetch_attachments({ attachments: ${all} })`)).toContain("10");
      expect(
        yield* refusal(
          `(async () => { for (const id of ${all}) await email.fetch_attachments({ attachments: [id] }) })()`,
        ),
      ).toBe("One script can get at most 10 files. Get the rest in another.");
      expect(
        yield* refusal('email.fetch_attachments({ attachments: ["ana@example.com/papers/99"] })'),
      ).toBe("That attachment isn't there any more.");
      expect(
        yield* refusal('email.fetch_attachments({ attachments: ["bo@example.com/papers/1"] })'),
      ).toMatch(/isn't an id from a connected account/);
    }),
    withFiles(
      Array.from({ length: 11 }, (_, index): File => [`${index}.txt`, "text/plain", `${index}`]),
    ),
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
        raw: lease,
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

it.live("doesn't ask for what an account's owner didn't allow, and says so", () =>
  withMail(
    Effect.gen(function* () {
      const notAllowed = (what: string, account: string) =>
        `The owner hasn't let you ${what} in ${account}. ${howToAllow}`;
      yield* signInAs(ana, /gmail\.(modify|compose)/);
      yield* signInAs(bo, /gmail/);

      expect(yield* returned("email.search({})")).toMatchObject({
        threads: [{ account: ana }, { account: ana }],
        problems: [{ account: bo, message: notAllowed("read email", bo) }],
      });
      expect(
        yield* refusal(
          'email.create_draft({ to: [], subject: "x", text: "y", from: "ana@example.com" })',
        ),
      ).toBe(notAllowed("write drafts", ana));
      expect(
        yield* refusal('email.update({ thread: "ana@example.com/thread-dinner", unread: false })'),
      ).toBe(notAllowed("archive email and mark it as read", ana));
      expect(yield* refusal('email.search({ accounts: ["bo@example.com"] })')).toBe(
        notAllowed("read email", bo),
      );
    }),
  ),
);

it.live("reads email and a nook in one script", () =>
  withMail(
    Effect.gen(function* () {
      yield* signInAs(ana);
      const { call } = yield* startThings.pipe(Effect.provide(NodeFileSystem.layer));
      yield* call("addItem", { title: "Dinner" });

      expect(
        yield* returned(`(async () => {
          const [todo] = await things.items({ done: false });
          const { threads } = await email.search({ text: todo.title });
          return [todo.title, threads.map(({ subject }) => subject)];
        })()`),
      ).toEqual(["Dinner", ["Re: dinner"]]);
    }),
  ),
);
