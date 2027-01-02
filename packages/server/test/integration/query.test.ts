import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { createEvent, updateEvent } from "#calendar/events.ts";
import { nameGroup, threadFor } from "#external/threads.ts";
import { ownerId, personFor } from "#people.ts";
import { answer } from "#query/answer.ts";
import { runQuery } from "#query/run.ts";
import { guessTimeZone } from "#settings.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent } from "#thread/events.ts";
import { mainThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { query } from "#tools/query.ts";
import { toListeners } from "#updates.ts";
import { addInput, takeInputs } from "./queueing.ts";
import { main, NewDatabase, OnlyOwnCalendars, side } from "./new-database.ts";
import { rowId } from "./row-numbers.ts";

const Services = OnlyOwnCalendars.pipe(
  Layer.provideMerge(Layer.mergeAll(NewDatabase, toListeners, inProcess)),
);

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const talk = (threadId: string, authorId: string, said: string, answered: string) =>
  Effect.gen(function* () {
    yield* addInput({ threadId, data: { authorId, content: [{ type: "text", text: said }] } });
    const claim = yield* Effect.flatMap(claimThread(), Effect.fromOption);
    yield* takeInputs(claim);
    yield* appendEvent(claim, {
      type: "tool-started",
      data: { toolCallId: `call-${said}`, name: "web__fetch", arguments: { url: said } },
    });
    yield* appendEvent(claim, {
      type: "tool-finished",
      data: {
        toolCallId: `call-${said}`,
        content: [{ type: "text", text: "A page." }],
        isError: false,
      },
    });
    yield* appendEvent(claim, {
      type: "model-responded",
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [{ type: "text", text: answered }],
        usage,
        stopReason: "stop",
      },
    });
    yield* appendEvent(claim, { type: "turn-finished", data: { reason: "done" } });
    yield* releaseClaim(claim);
  });

const rows = (sql: string) => Effect.map(runQuery(main, sql), ({ rows }) => rows);
const refusal = (sql: string) =>
  Effect.map(Effect.flip(runQuery(main, sql)), (error) =>
    error._tag === "QueryFailed" ? error.message : String(error),
  );

const startsManyPrograms = { timeout: 20_000 };

it.live(
  "answers over every thread, who said what, and what was done",
  () =>
    Effect.gen(function* () {
      yield* guessTimeZone("Asia/Tokyo");
      const sql = yield* SqlClient.SqlClient;
      const main = yield* mainThread();
      const { id, threadId } = yield* threadFor("telegram", "-100", "shared");
      const ana = yield* personFor("telegram", "9", "Ana");
      yield* nameGroup(id, "Family");
      yield* talk(main, yield* ownerId(), "Book the dentist", "Done.");
      yield* talk(threadId, ana, "Dinner at eight?", "Noted.");

      expect(
        yield* rows(`select threads.kind, threads.title, who, text from messages
        join threads on threads.id = messages.thread_id order by messages.id`),
      ).toEqual([
        ["main", null, "owner", "Book the dentist"],
        ["main", null, "lumkin", "Done."],
        ["group", "Family", "Ana", "Dinner at eight?"],
        ["group", "Family", "lumkin", "Noted."],
      ]);
      expect(
        yield* rows("select name, input ->> 'url', result, failed from tool_calls order by input"),
      ).toEqual([
        ["web__fetch", "Book the dentist", "A page.", 0],
        ["web__fetch", "Dinner at eight?", "A page.", 0],
      ]);

      const [sent] = yield* sql<{
        readonly at: number;
      }>`select max(sent_at) as at from message_text`;
      const local = Temporal.Instant.fromEpochMilliseconds(sent?.at ?? 0)
        .toZonedDateTimeISO("Asia/Tokyo")
        .toPlainDateTime()
        .toString({ smallestUnit: "second" })
        .replace("T", " ");
      expect(yield* rows("select max(at) from messages")).toEqual([[local]]);
      expect(
        yield* rows("select count(*) from messages where at >= date(now(), '-1 day')"),
      ).toEqual([[4]]);
    }).pipe(Effect.provide(Services)),
  startsManyPrograms,
);

it.live(
  "has a row for each date on the calendar, as it's been changed",
  () =>
    Effect.gen(function* () {
      yield* guessTimeZone("Asia/Tokyo");
      const main = yield* mainThread();
      const soon = Temporal.Now.plainDateISO("Asia/Tokyo").add({ days: 1 });
      const on = (days: number) => soon.add({ days }).toString();

      yield* createEvent(main, {
        title: "Piano",
        starts: `${on(0)}T17:00`,
        repeats: "FREQ=WEEKLY;COUNT=4",
      });
      yield* updateEvent(main, yield* rowId("calendar_events", 1), {
        on: on(7),
        which: "this",
        starts: `${on(8)}T18:00`,
        ends: `${on(8)}T20:00`,
      });
      yield* createEvent(main, { title: "Holiday", starts: on(1), ends: on(2) });
      yield* createEvent(main, { title: "Old", starts: "2001-01-01T09:00" });

      expect(
        yield* rows("select title, on_date, starts, ends, all_day from calendar order by starts"),
      ).toEqual([
        ["Old", null, "2001-01-01 09:00:00", "2001-01-01 10:00:00", 0],
        ["Piano", `${on(0)}T17:00`, `${on(0)} 17:00:00`, `${on(0)} 18:00:00`, 0],
        ["Holiday", null, `${on(1)} 00:00:00`, `${on(3)} 00:00:00`, 1],
        ["Piano", `${on(7)}T17:00`, `${on(8)} 18:00:00`, `${on(8)} 20:00:00`, 0],
        ["Piano", `${on(14)}T17:00`, `${on(14)} 17:00:00`, `${on(14)} 18:00:00`, 0],
        ["Piano", `${on(21)}T17:00`, `${on(21)} 17:00:00`, `${on(21)} 18:00:00`, 0],
      ]);
      expect(
        yield* rows(`select round(sum(julianday(ends) - julianday(starts)) * 24, 1)
        from calendar where title = 'Piano'`),
      ).toEqual([[5]]);
    }).pipe(Effect.provide(Services)),
  startsManyPrograms,
);

it.live(
  "reads nothing else, however it's asked",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`insert into secrets (name, nonce, ciphertext, tag) values ('key', x'01', x'02', x'03')`;
      const only = "Only SELECT works here, on messages, threads, tool_calls, calendar.";

      const attempts = [
        "select * from secrets",
        "select * from main.secrets",
        "select count(*) from secrets",
        "select count(*) from SECRETS",
        "select 1 from secrets",
        "with q as (select count(*) as c from secrets) select 1 from q",
        "select exists (select 1 from secrets where name = 'key')",
        "with messages as (select * from secrets) select * from messages",
        "with secrets as (select * from main.secrets) select * from secrets",
        "select (select hex(ciphertext) from secrets) from threads",
        "select text from messages union all select name from secrets",
        "select * from sessions",
        "select * from passkeys",
        "select * from settings",
        "select * from calendar_events",
        "select sql from sqlite_master",
        "select sql from sqlite_temp_schema",
        "select * from pragma_table_info('secrets')",
        "select * from dbstat",
        "pragma table_info(secrets)",
        "attach ':memory:' as other",
        "delete from calendar",
        "update message_text set text = ''",
        "drop table secrets",
        "create temp table mine (x)",
        "vacuum into '/tmp/lumkin-copy.db'",
        "select load_extension('x')",
      ];
      const [database] = yield* sql<{ readonly file: string }>`
      select file from pragma_database_list where name = 'main'
    `;
      const about = {
        file: database?.file ?? "",
        zone: "UTC",
        now: 0,
        within: 1000,
        calendar: [],
      };

      expect(answer({ ...about, sql: "select id from threads" })).toMatchObject({ ok: true });
      expect(attempts.map((attempt) => [attempt, answer({ ...about, sql: attempt })])).toEqual(
        attempts.map((attempt) => [attempt, { ok: false, message: only }]),
      );
      expect(yield* refusal("select * from secrets")).toBe(only);
      expect(yield* refusal("select 1; select 2")).toBe("Give one SELECT at a time.");
      expect(yield* refusal("select nope from messages")).toContain("no such column: nope");
      expect(yield* sql`select name from secrets`).toEqual([{ name: "key" }]);
    }).pipe(Effect.provide(Services)),
  startsManyPrograms,
);

const numbers = (most: number) =>
  `with recursive n (x) as (select 1 union all select x + 1 from n where x < ${most})`;

it.live(
  "waits for a database that's locked for a moment",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      yield* sql`pragma locking_mode = exclusive`;
      yield* guessTimeZone("Asia/Tokyo");
      const asked = yield* Effect.forkChild(
        rows("select count(*) from threads where kind = 'main'"),
      );
      yield* Effect.sleep("2 seconds");
      yield* sql`pragma locking_mode = normal`;
      yield* sql`select count(*) from threads`;

      expect(yield* Fiber.join(asked)).toEqual([[1]]);
    }).pipe(Effect.provide(Services)),
  startsManyPrograms,
);

it.live("stops one that takes too long, and cuts off one that says too much", () =>
  Effect.gen(function* () {
    const slow = `${numbers(100_000)} select count(*) from n a, n b, n c`;
    const [took, error] = yield* Effect.timed(
      Effect.flip(runQuery(main, slow, Duration.seconds(1))),
    );

    expect(error).toMatchObject({ message: expect.stringContaining("so it was stopped") });
    expect(Duration.toMillis(took)).toBeLessThan(3000);

    const { rows, more } = yield* runQuery(main, `${numbers(5000)} select x from n`);
    expect(rows).toHaveLength(1000);
    expect(more).toBe(true);
  }).pipe(Effect.provide(Services)),
);

it.live("stops one that uses too much memory", () =>
  Effect.gen(function* () {
    const long = Array.from({ length: 80 }, (_, n) => `group_concat(hex(zeroblob(${90_000 + n})))`);

    expect(yield* refusal(`${numbers(50)} select ${long.join(", ")} from n`)).toBe(
      "It used too much memory, so it was stopped. Ask for less at once.",
    );
    expect(yield* refusal("select hex(zeroblob(9000000))")).toContain("too big");
  }).pipe(Effect.provide(Services)),
);

it.live(
  "tells the model its rows, or what to fix",
  () =>
    Effect.gen(function* () {
      const run = (sql: string) => query.run({ sql }, { threadId: main, callId: "call" });

      expect(yield* run("select id, kind from threads order by kind desc;")).toEqual([
        {
          type: "text",
          text: `Times are in UTC.\n["id","kind"]\n["${main}","main"]\n["${side}","group"]`,
        },
      ]);
      expect(yield* run("select id from threads where id = 'missing'")).toEqual([
        { type: "text", text: "No rows." },
      ]);
      expect(yield* run("select hex(zeroblob(2000000))")).toEqual([
        { type: "text", text: "The first row is too long to show. Select less of it." },
      ]);
      expect(yield* Effect.flip(run("select * from secrets"))).toMatchObject({
        _tag: "ToolFailed",
      });
    }).pipe(Effect.provide(Services)),
  startsManyPrograms,
);
