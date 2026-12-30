import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { wordsIn } from "@lumkin/words/languages.ts";
import { Channels } from "#external/channel.ts";
import { recordFailure } from "#automations/failures.ts";
import { sendFromRun } from "#automations/messages.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { Control } from "#control/control.ts";
import { oneQueue } from "#database/migrations/0027-one-queue.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "#database/open.ts";
import { heldIn } from "#held/actions.ts";
import { Member } from "#member/member.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { type Event, readEvents } from "#thread/events.ts";
import { takeFromQueue } from "#thread/queue.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { nextOnTelegram } from "../next-on-telegram.ts";

const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

const [direct, group, build, person] = [uuid(2), uuid(3), uuid(4), uuid(5)];
const [bins, news, nook] = [uuid(10), uuid(11), uuid(12)];
const runs = [uuid(20), uuid(21), uuid(22), uuid(23), uuid(24)] as const;
const [told, telling, failedBefore, failing, lent] = runs;
const ranAs = (run: string) => uuid(51 + runs.findIndex((id) => id === run));
const page = `https://lumkin.test/nooks/${nook}`;

const old = migrations.slice(0, migrations.indexOf(oneQueue));

const opened = (folder: string, list: typeof migrations) =>
  ApplePush.layer.pipe(
    Layer.provideMerge(Layer.fresh(databaseIn(folder, "lumkin.db", list))),
    Layer.provideMerge(Layer.merge(Control.layer, Layer.succeed(Member, { id: person, folder }))),
    Layer.provideMerge(
      ConfigProvider.layerAdd(
        ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder, LUMKIN_URL: "https://lumkin.test" }),
        {
          asPrimary: true,
        },
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(toListeners, inProcess, NodeFileSystem.layer, Channels.layerFrom<never>()),
    ),
  );

const inFolder = <A, E, R>(test: (folder: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* test(yield* fs.makeTempDirectoryScoped());
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer));

const add = Effect.fnUntraced(function* (table: string, ...rows: ReadonlyArray<object>) {
  const sql = yield* SqlClient.SqlClient;

  for (const row of rows) {
    yield* sql`insert into ${sql(table)} ${sql.insert({ created_at: 0, ...row })}`;
  }
});

const json = JSON.stringify;
const text = (said: string) => [{ type: "text", text: said }];
const refusal = { message: "No quota.", reason: "QuotaExhaustedError", provider: "openai_api" };

const event = (id: number, thread_id: string, type: string, data: object, more: object = {}) => ({
  id: uuid(id),
  thread_id,
  type,
  data: json(data),
  ...more,
});

const nothingUsed = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const refused = (id: number, thread_id: string, more: object = {}) => [
  event(id, thread_id, "model-responded", {
    api: "a",
    provider: "p",
    model: "m",
    content: [],
    usage: nothingUsed,
    stopReason: "error",
    error: refusal,
    ...more,
  }),
  event(id + 100, thread_id, "turn-finished", { reason: "failed" }),
];

const aboutNook = (state: string, error?: object) => ({
  nook: { id: nook, name: "Recipes", threadId: build, state, ...(error && { error }) },
});

const email = {
  kind: "email",
  account: "me@example.com",
  to: ["cy@example.com"],
  cc: [],
  bcc: [],
  subject: "Cake",
  text: "Hi.",
  replyTo: null,
};

const share = {
  kind: "share",
  group: { threadId: group, name: null },
  words: "She's free.",
  why: "They're planning.",
  from: [],
  record: null,
  until: null,
};

const held = (id: number, toolCallId: string, state: string, more: object = {}) => ({
  id: uuid(id),
  thread_id: direct,
  tool_call_id: toolCallId,
  action: json(email),
  state,
  changed_at: 0,
  ...more,
});

const setUp = Effect.gen(function* () {
  yield* add("people", { id: person });
  yield* add("threads", ...[direct, group, build, ...runs].map((id) => ({ id })));
  yield* add(
    "external_threads",
    ...[direct, group].map((id) => ({
      id,
      provider: "telegram",
      external_id: id,
      audience: id === group ? "shared" : "private",
      workspace_id: id === group ? group : null,
      thread_id: id,
    })),
  );
  yield* add(
    "automations",
    { id: bins, thread_id: group, message: "Bins.", trigger: "{}", changed_at: 0 },
    {
      id: news,
      thread_id: direct,
      name: "News",
      instructions: "Sum it up.",
      trigger: "{}",
      changed_at: 0,
    },
  );
  yield* add("nook_builds", {
    id: uuid(40),
    nook_id: nook,
    name: "Recipes",
    thread_id: build,
    from_thread_id: direct,
    model: "{}",
    designs: 1,
    asked_from: 1,
    state: "published",
  });
  yield* add(
    "automation_runs",
    { id: uuid(50), automation_id: bins, due_at: 1 },
    ...runs.map((thread_id, index) => ({
      id: ranAs(thread_id),
      automation_id: news,
      thread_id,
      due_at: index,
    })),
  );
});

const asked = { authorId: person, content: text("One") };
const looks = { ...asked, automationId: news };
const builds = { ...asked, background: "Asked for in a thread." };
const lunch = { title: "Lunch", place: "", from: 1, to: 2, allDay: false };

const everythingWaits = Effect.gen(function* () {
  yield* setUp;
  yield* add(
    "events",
    event(60, direct, "sent", { automationId: news, runThreadId: told, content: text("Sunny.") }),
    event(61, direct, "run-failed", {
      automationId: news,
      name: "News",
      runThreadId: failedBefore,
      error: refusal,
    }),
    event(64, direct, "turn-finished", { reason: "done" }),
    ...refused(62, failing),
    ...refused(63, lent, { lentBy: person }),
  );
  yield* add(
    "queue",
    { id: uuid(70), thread_id: direct, data: json(asked), created_at: 10 },
    { id: uuid(71), thread_id: telling, data: json(looks), created_at: 11 },
    { id: uuid(72), thread_id: build, data: json(builds), created_at: 12 },
    { id: uuid(73), thread_id: direct, data: json(asked), created_at: 60 },
  );
  yield* add(
    "held_actions",
    held(80, "sent", "done", { changed_at: 24 }),
    held(81, "unsent", "failed", { changed_at: 25, problem: "Too long" }),
    held(82, "shown", "waiting", { action: json(share) }),
    held(83, "known", "done", { told: 1 }),
  );
  yield* add(
    "automation_messages",
    { run_id: ranAs(told), tool_call_id: "a", text: "Sunny.", event_id: uuid(60) },
    {
      run_id: ranAs(telling),
      tool_call_id: "a",
      text: "Rain.",
      thread_id: direct,
      created_at: 13,
    },
    {
      run_id: uuid(50),
      tool_call_id: "",
      text: "",
      about: json(lunch),
      thread_id: null,
      created_at: 14,
    },
    {
      run_id: ranAs(telling),
      tool_call_id: "b",
      text: "She's free.",
      thread_id: direct,
      held_id: uuid(82),
      created_at: 15,
    },
  );
  yield* add(
    "automation_failures",
    { run_id: ranAs(failedBefore), event_id: uuid(61) },
    { run_id: ranAs(failing), thread_id: direct, created_at: 16 },
    { run_id: ranAs(lent), thread_id: null, created_at: 17 },
  );
  yield* add("own_messages", { thread_id: direct, text: "Hello.", created_at: 18 });
  yield* add(
    "nook_messages",
    ...[
      { state: "asking", text: "One list?", created_at: 19 },
      { state: "published", text: "Ready.", created_at: 20 },
      { state: "failed", text: "", error: json(refusal), created_at: 21 },
    ].map((row) => ({ thread_id: direct, build_thread_id: build, ...row })),
  );
  yield* add(
    "asks",
    {
      id: uuid(90),
      thread_id: direct,
      tool_call_id: "joined",
      kind: "machine",
      detail: json({ kind: "machine", name: "optiplex" }),
      answer: "connected",
      result: "Added.",
      created_at: 22,
    },
    {
      id: uuid(91),
      thread_id: direct,
      tool_call_id: "not-now",
      kind: "machine",
      answer: "declined",
      created_at: 23,
    },
    { id: uuid(92), thread_id: direct, tool_call_id: "open", kind: "google", created_at: 24 },
  );
});

const waiting = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly threadId: string; readonly kind: string }>`
    select thread_id as threadId, kind from queue order by seq
  `;
});

const said = ({ type, data }: Event) => ({ type, data });

const takeAll = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [last] = yield* sql<{ readonly seq: number }>`select max(seq) as seq from events`;
  const taken: Record<string, ReadonlyArray<ReturnType<typeof said>>> = {};

  for (;;) {
    const claim = Option.getOrUndefined(yield* claimThread());

    if (claim === undefined || claim.threadId in taken) {
      return taken;
    }
    yield* takeFromQueue(claim, { completed: true });
    taken[claim.threadId] = (yield* readEvents(claim.threadId))
      .filter(({ seq }) => seq > (last?.seq ?? 0))
      .map(said);
    yield* sql`
      insert into events (id, thread_id, type, data, created_at)
      values (${uuid(900 + Object.keys(taken).length)}, ${claim.threadId}, 'turn-finished',
        '{"reason":"done"}', 0)
    `;
    yield* releaseClaim(claim);
  }
});

const dumped = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const schema = yield* sql<{ readonly type: string; readonly name: string }>`
    select type, name, sql from sqlite_schema where name not like 'sqlite_%' order by type, name
  `;
  const tables = schema.filter(({ type }) => type === "table");
  const rows = yield* Effect.forEach(
    tables,
    ({ name }) => sql`select * from ${sql(name)} order by 1, 2`,
  );

  return JSON.stringify({ schema, rows });
});

it.live("moves everything that waited into the queue, oldest first, and loses none of it", () =>
  inFolder((folder) =>
    Effect.gen(function* () {
      yield* Effect.provide(everythingWaits, opened(folder, old));
      yield* Effect.gen(function* () {
        const inDirect = (kind: string) => ({ threadId: direct, kind });

        expect(yield* waiting).toEqual([
          inDirect("message"),
          { threadId: telling, kind: "automation" },
          { threadId: build, kind: "nook-request" },
          inDirect("notice"),
          { threadId: group, kind: "notice" },
          inDirect("notice"),
          inDirect("automation-failed"),
          inDirect("automation-failed"),
          inDirect("notice"),
          inDirect("nook-result"),
          inDirect("nook-result"),
          inDirect("nook-result"),
          inDirect("card-answer"),
          inDirect("card-answer"),
          inDirect("card-answer"),
          inDirect("card-answer"),
          inDirect("message"),
        ]);
        expect((yield* heldIn(direct, [])).map(({ toolCallId }) => toolCallId)).toEqual(
          expect.arrayContaining(["sent", "unsent", "shown"]),
        );

        const taken = yield* takeAll;
        const run = { automationId: news, name: "News", runThreadId: telling };
        const result = { id: nook, name: "Recipes", threadId: build };
        const input = { type: "input", data: { ...asked, receivedAt: 10, queueId: uuid(70) } };

        expect(taken[direct]).toEqual([
          { type: "sent", data: { ...run, content: text("Rain.") } },
          {
            type: "sent",
            data: {
              ...run,
              card: { id: uuid(82), group: null, why: "They're planning." },
              content: text("She's free."),
            },
          },
          { type: "run-failed", data: { ...run, runThreadId: failing, error: refusal } },
          {
            type: "run-failed",
            data: { ...run, runThreadId: lent, lent: { by: person, error: refusal } },
          },
          { type: "sent", data: { content: text("Hello.") } },
          { type: "answered", data: { toolCallId: "not-now", answer: "declined" } },
          {
            type: "answered",
            data: {
              toolCallId: "sent",
              answer: "settled",
              result: `Card ${uuid(80)} was sent.`,
            },
          },
          input,
          { type: "nook-result", data: { ...result, state: "asking", text: "One list?" } },
          {
            type: "nook-result",
            data: { ...result, state: "published", text: "Ready.", link: page },
          },
          { type: "nook-result", data: { ...result, state: "failed", text: "", error: refusal } },
          {
            type: "answered",
            data: {
              toolCallId: "joined",
              answer: "connected",
              result: "Added.",
              connected: { kind: "machine", name: "optiplex" },
            },
          },
          {
            type: "answered",
            data: {
              toolCallId: "unsent",
              answer: "settled",
              result: expect.stringContaining('What went wrong: "Too long"'),
            },
          },
          { type: "input", data: { ...asked, receivedAt: 60, queueId: uuid(73) } },
        ]);
        expect(taken[group]).toEqual([
          { type: "sent", data: { automationId: bins, event: lunch, content: [] } },
          { type: "turn-finished", data: { reason: "done" } },
        ]);
        expect(taken[telling]).toMatchObject([{ type: "input", data: looks }]);
        expect(taken[build]).toMatchObject([{ type: "input", data: builds }]);
        expect(yield* waiting).toEqual([]);
      }).pipe(Effect.provide(opened(folder, migrations)));
    }),
  ),
);

it.live("sends nothing a second time when a run is tried again", () =>
  inFolder((folder) =>
    Effect.gen(function* () {
      yield* Effect.provide(everythingWaits, opened(folder, old));
      yield* Effect.gen(function* () {
        const before = yield* waiting;

        yield* sendFromRun(told, "a", "Sunny.");
        yield* sendFromRun(telling, "a", "Rain.");
        yield* recordFailure(failedBefore);
        yield* recordFailure(failing);
        expect(yield* waiting).toEqual(before);

        yield* takeAll;
        yield* sendFromRun(telling, "a", "Rain.");
        yield* recordFailure(failing);
        expect(yield* waiting).toEqual([]);

        yield* sendFromRun(telling, "c", "Snow.");
        expect(yield* waiting).toHaveLength(1);
      }).pipe(Effect.provide(opened(folder, migrations)));
    }),
  ),
);

const oldNooks = Effect.gen(function* () {
  const linked = { external_thread_id: direct, direction: "out", part: 0 };

  yield* setUp;
  yield* add(
    "events",
    event(60, direct, "sent", { ...aboutNook("asking"), content: text("One *list*?") }),
    event(61, direct, "sent", { ...aboutNook("published"), content: text("Ready.") }),
    event(62, direct, "sent", { ...aboutNook("failed", refusal), content: [] }),
    event(63, direct, "sent", { ...aboutNook("failed"), content: [] }),
    event(64, direct, "sent", {
      nook: { ...aboutNook("published").nook, id: uuid(13), name: "Gone" },
      content: text("Done."),
    }),
    event(65, direct, "sent", { content: text("Untouched.") }),
    event(66, direct, "turn-finished", { reason: "done" }),
  );
  yield* Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into message_text (event_id, seq, thread_id, sent_at, text)
      select id, seq, thread_id, created_at, 'Ready.' from events where id = ${uuid(61)}
    `,
  );
  yield* add(
    "external_messages",
    ...[60, 61, 62, 63].map((id) => ({ ...linked, external_id: `${id}`, event_id: uuid(id) })),
  );
});

const textsIn = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) =>
    events.flatMap(({ type, data }) => (type === "sent" ? [data] : [])),
  );

for (const language of ["en", "zh-Hans"] as const) {
  it.live(`turns old nook messages into plain ones, in ${language}`, () =>
    inFolder((folder) =>
      Effect.gen(function* () {
        const { nooksOpen, failuresRun } = wordsIn[language];
        const name = "Recipes";
        const ready = `Ready.\n\n[${nooksOpen({ name })}](${page})`;
        const gone = `Done.\n\n[${nooksOpen({ name: "Gone" })}](https://lumkin.test/nooks/${uuid(13)})`;

        yield* Effect.gen(function* () {
          yield* oldNooks;
          if (language !== "en") {
            yield* Effect.flatMap(
              SqlClient.SqlClient,
              (sql) => sql`insert into settings values ('locale.language', ${json(language)}, 0)`,
            );
          }
        }).pipe(Effect.provide(opened(folder, old)));
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const sent = yield* textsIn(direct);
          const texts = sent.map(({ content }) =>
            content.map((part) => (part.type === "text" ? part.text : "")).join(),
          );

          expect(sent.map((data) => Object.keys(data))).toEqual(sent.map(() => ["content"]));
          expect(texts).toEqual([
            "**Recipes**\n\nOne *list*?",
            ready,
            expect.stringContaining(failuresRun({ name })),
            failuresRun({ name }),
            gone,
            "Untouched.",
          ]);
          expect(texts[2]?.length).toBeGreaterThan(failuresRun({ name }).length);
          expect(yield* sql`select text from message_text where event_id = ${uuid(61)}`).toEqual([
            { text: ready },
          ]);
          expect(yield* waiting).toEqual([]);
          expect(yield* claimThread()).toEqual(Option.none());

          const next = Option.getOrThrow(yield* nextOnTelegram(direct, 0));

          expect(next).toMatchObject({
            eventId: uuid(64),
            part: { html: expect.stringMatching(/^Done\./) },
          });
          yield* Effect.flip(sql`update events set type = 'x'`);
          yield* Effect.flip(sql`delete from events`);
        }).pipe(Effect.provide(opened(folder, migrations)));
      }),
    ),
  );
}

it.live("leaves a database exactly as it was when it fails partway, and works the next time", () =>
  inFolder((folder) =>
    Effect.gen(function* () {
      yield* Effect.provide(everythingWaits, opened(folder, old));
      const before = yield* Effect.provide(dumped, opened(folder, old));

      for (const kept of oneQueue.statements.keys()) {
        const broken = [
          ...old,
          {
            ...oneQueue,
            statements: [...oneQueue.statements.slice(0, kept + 1), "select broken from nowhere"],
          },
        ];

        yield* waiting.pipe(Effect.provide(opened(folder, broken)), Effect.sandbox, Effect.flip);
      }

      expect(yield* Effect.provide(dumped, opened(folder, old))).toBe(before);
      expect(yield* Effect.provide(waiting, opened(folder, migrations))).toHaveLength(17);
    }),
  ),
);

it.live("updates every older version, and starts empty on a new one", () =>
  Effect.forEach([1, 5, 12, 20, 25, old.length], (versions) =>
    inFolder((folder) =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          yield* add("threads", { id: direct });
          yield* add("events", event(60, direct, "sent", { content: text("Untouched.") }));
          yield* add("queue", { id: uuid(70), thread_id: direct, data: json(asked) });
          yield* add("automations", {
            id: bins,
            thread_id: direct,
            message: "Bins.",
            trigger: "{}",
            deleted_at: 1,
            changed_at: 0,
          });
        }).pipe(Effect.provide(opened(folder, migrations.slice(0, versions))));

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          expect(yield* waiting).toEqual([{ threadId: direct, kind: "message" }]);
          expect(yield* textsIn(direct)).toEqual([{ content: text("Untouched.") }]);
          expect(
            yield* sql`
              select people.owner from automations join people on people.id = automations.asked_by
            `,
          ).toEqual(versions < old.length ? [{ owner: 1 }] : []);
          yield* Effect.flip(sql`update automations set message = 'Mine'`);
        }).pipe(Effect.provide(opened(folder, migrations)));
      }),
    ),
  ).pipe(
    Effect.andThen(
      inFolder((folder) =>
        Effect.gen(function* () {
          expect(yield* waiting).toEqual([]);
        }).pipe(Effect.provide(opened(folder, migrations))),
      ),
    ),
  ),
);
