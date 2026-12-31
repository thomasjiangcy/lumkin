import { expect, it } from "@effect/vitest";
import { Clock, DateTime, Duration, Effect, Fiber, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { RunAutomations } from "#automations/runs.ts";
import { dueScripts, makeScriptRunner } from "#automations/scripts.ts";
import { Draining, makeDraining } from "#draining.ts";
import { Environments } from "#environment/environments.ts";

import * as LocalFiles from "#files/local.ts";
import { ownerId } from "#people.ts";
import { guessTimeZone } from "#settings.ts";
import { claimThread } from "#thread/claims.ts";
import { readEvents } from "#thread/events.ts";
import { runIteration } from "#thread/worker.ts";
import { inProcess } from "#thread/wakeup.ts";
import {
  createScript,
  deleteScheduled,
  listScheduled,
  updateAutomation,
  updateScript,
} from "#tools/automations.ts";
import { toListeners } from "#updates.ts";
import { calls, setRules } from "./emulator.ts";
import { inDatabase, setTo } from "./home.ts";
import { accounts, club, family, inAGroup, username } from "./in-a-group.ts";
import { main, NewDatabase, NewWorkspace, NothingConnected } from "./new-database.ts";
import { calling, says as replies } from "./nooks/chatting.ts";
import { says } from "./saying.ts";
import { soon, until } from "./waiting.ts";

const Services = Layer.mergeAll(
  NewDatabase,
  NewWorkspace,
  NothingConnected,
  toListeners,
  inProcess,
  TestClock.layer(),
);
const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));
const context = { threadId: main, callId: "call" };
const said = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("");

const waiting = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly kind: string; readonly data: string }>`
    select kind, data from queue where kind in ('notice', 'script-failed') order by seq
  `;

  yield* sql`delete from queue`;

  return rows.map(({ kind, data }) => ({ kind, ...JSON.parse(data) }));
});
const outcomes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly outcome: string }>`
    select outcome from automation_runs order by rowid
  `;

  return rows.map(({ outcome }) => outcome);
});

const start = Effect.gen(function* () {
  yield* TestClock.setTime(at("2026-12-27T08:59:00Z"));
  yield* guessTimeZone("Etc/UTC");
  yield* says(main, yield* ownerId());
});
const daily = Effect.fnUntraced(function* (command: string, posts_output = true) {
  yield* createScript.run(
    {
      name: "Planner report",
      purpose: "The open jobs.",
      command,
      posts_output,
      at: "2026-12-27T09:00",
      repeats: "FREQ=DAILY",
    },
    context,
  );
  const sql = yield* SqlClient.SqlClient;
  const [made] = yield* sql<{ readonly id: string }>`
    select id from automations order by rowid desc limit 1
  `;

  return made?.id ?? "";
});
const onDay = Effect.fnUntraced(function* (date: string, time = "09:00") {
  yield* TestClock.setTime(at(`${date}T${time}:00Z`));
  yield* Effect.forEach(yield* dueScripts(), makeScriptRunner());

  return yield* waiting;
});

it.live("posts what a script printed, exactly, and nothing when it printed nothing", () =>
  Effect.gen(function* () {
    yield* start;
    const id = yield* daily(
      `printf '\\033[1m*3* open_jobs\\033[0m\\n  - Ana\\n'; echo working >&2; echo "$LAST_RUN_AT"`,
    );

    expect(yield* onDay("2026-12-27", "08:59")).toEqual([]);
    expect(yield* onDay("2026-12-27")).toEqual([
      {
        kind: "notice",
        automationId: id,
        name: "Planner report",
        content: [{ type: "text", text: "\\*3\\* open\\_jobs\\\n\u00a0\u00a0- Ana" }],
      },
    ]);
    expect(yield* onDay("2026-12-27", "09:01")).toEqual([]);
    expect(JSON.stringify(yield* onDay("2026-12-28"))).toContain("2026-12-27T09:00:00.000Z");

    yield* updateScript.run({ id, command: "echo; true" }, context);
    expect(yield* onDay("2026-12-29")).toEqual([]);
    expect(yield* outcomes).toEqual(["worked", "worked", "worked"]);
  }).pipe(Effect.provide(Services)),
);

it.live("never posts what a quiet script printed, but still says when it failed", () =>
  Effect.gen(function* () {
    yield* start;
    const id = yield* daily("echo Downloaded 5 files", false);
    expect(yield* onDay("2026-12-27")).toEqual([]);

    yield* updateScript.run({ id, command: `head -c 30000 /dev/zero | tr '\\0' x` }, context);
    expect(yield* onDay("2026-12-28")).toEqual([]);
    expect(yield* outcomes).toEqual(["worked", "worked"]);

    yield* updateScript.run({ id, command: "echo Downloaded 2 files; exit 3" }, context);
    expect(yield* onDay("2026-12-29")).toMatchObject([
      {
        kind: "script-failed",
        postsOutput: false,
        problem: "error",
        exitCode: 3,
        output: "Downloaded 2 files",
      },
    ]);

    yield* updateScript.run({ id, command: "echo Now it posts", posts_output: true }, context);
    expect(yield* onDay("2026-12-30")).toMatchObject([
      { kind: "notice", content: [{ text: "Now it posts" }] },
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("says a script failed at most once a day until it works again", () =>
  Effect.gen(function* () {
    yield* start;
    const id = yield* daily("echo half; echo The token was refused >&2; exit 1");
    yield* updateScript.run({ id, repeats: "FREQ=HOURLY" }, context);

    expect(yield* onDay("2026-12-27")).toEqual([
      {
        kind: "script-failed",
        automationId: id,
        name: "Planner report",
        instructions: "The open jobs.",
        command: "echo half; echo The token was refused >&2; exit 1",
        postsOutput: true,
        problem: "error",
        exitCode: 1,
        output: "half\nThe token was refused",
      },
    ]);
    expect(yield* onDay("2026-12-27", "10:00")).toEqual([]);
    expect(yield* onDay("2026-12-28", "00:00")).toHaveLength(1);
    expect(yield* onDay("2026-12-28", "01:00")).toEqual([]);

    yield* updateScript.run({ id, command: "echo Fixed" }, context);
    expect(yield* onDay("2026-12-28", "02:00")).toMatchObject([{ kind: "notice" }]);
    yield* updateScript.run({ id, command: `head -c 30000 /dev/zero | tr '\\0' x` }, context);
    expect(yield* onDay("2026-12-28", "03:00")).toMatchObject([{ problem: "too-much" }]);
  }).pipe(Effect.provide(Services)),
);

it.live("says a script didn't finish when Lumkin can't look into it", () =>
  Effect.gen(function* () {
    yield* start;
    yield* daily("exit 1");
    yield* TestClock.setTime(at("2026-12-27T09:00:00Z"));
    yield* Effect.forEach(yield* dueScripts(), makeScriptRunner());

    const claim = yield* Effect.flatMap(claimThread(), Effect.fromOption);
    yield* runIteration(claim, () => Effect.succeed("failed" as const));
    expect((yield* readEvents(main)).slice(-3)).toMatchObject([
      { type: "script-failed" },
      { type: "sent", data: { content: [{ text: "Planner report didn't finish." }] } },
      { type: "turn-finished", data: { reason: "failed" } },
    ]);
  }).pipe(Effect.provide(Layer.provideMerge(LocalFiles.layer, Services))),
);

it.live("stops a script after four minutes, and lets a server that's stopping wait for it", () =>
  Effect.gen(function* () {
    yield* start;
    yield* daily("echo Started; echo > started; exec sleep 600");
    yield* TestClock.setTime(at("2026-12-27T09:00:00Z"));
    const { cwd } = yield* Effect.flatMap(Environments, ({ forThread }) => forThread(main));
    const { existsSync } = yield* Effect.promise(() => import("node:fs"));
    const draining = makeDraining();
    const [script] = yield* dueScripts();
    if (script === undefined) {
      return yield* Effect.die("Nothing was due");
    }
    const run = makeScriptRunner();
    const running = yield* Effect.forkScoped(
      Effect.provideService(run(script), Draining, draining),
    );

    yield* TestClock.withLive(until(() => existsSync(`${cwd}/started`)));
    yield* run(script);
    expect(yield* dueScripts()).toEqual([]);
    expect(yield* outcomes).toEqual(["running"]);

    const stopped = yield* Effect.forkScoped(draining.drain);
    yield* TestClock.adjust(Duration.seconds(30));
    expect(stopped.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust(Duration.minutes(4));
    yield* Fiber.join(running);
    yield* Fiber.join(stopped);
    expect(yield* waiting).toMatchObject([
      { kind: "script-failed", problem: "too-long", output: "Started" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("doesn't run a script again that was cut off when Lumkin stopped", () =>
  Effect.gen(function* () {
    yield* start;
    const id = yield* daily("echo Again");
    yield* TestClock.setTime(at("2026-12-27T09:00:30Z"));
    const sql = yield* SqlClient.SqlClient;
    yield* sql`insert into automation_runs ${sql.insert({
      id: "00000000-0000-4000-8000-0000000000aa",
      automation_id: id,
      due_at: at("2026-12-27T09:00:00Z"),
      outcome: "running",
      created_at: at("2026-12-27T09:00:00Z"),
    })}`;

    yield* Layer.build(RunAutomations);
    yield* TestClock.withLive(
      soon(
        Effect.flatMap(outcomes, (all) => (all[0] === "failed" ? Effect.void : Effect.fail(all))),
      ),
    );
    yield* Effect.repeat(Effect.yieldNow, { times: 100 });
    expect(yield* outcomes).toEqual(["failed"]);
    expect(yield* waiting).toMatchObject([{ kind: "script-failed", problem: "cut-off" }]);

    yield* TestClock.setTime(at("2026-12-28T09:00:00Z"));
    yield* TestClock.withLive(
      soon(
        Effect.flatMap(outcomes, (all) => (all[1] === "worked" ? Effect.void : Effect.fail(all))),
      ),
    );
    expect(yield* waiting).toMatchObject([{ kind: "notice", content: [{ text: "Again" }] }]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("posts nothing once the script is deleted, and doesn't run it when paused", () =>
  Effect.gen(function* () {
    yield* start;
    const id = yield* daily("echo Hello");
    yield* TestClock.setTime(at("2026-12-27T09:00:00Z"));
    const due = yield* dueScripts();

    yield* updateScript.run({ id, paused: true }, context);
    yield* Effect.forEach(due, makeScriptRunner());
    expect(yield* onDay("2026-12-28")).toEqual([]);
    expect(yield* outcomes).toEqual([]);

    expect(said(yield* listScheduled.run({}, context))).toContain(
      'Planner report, paused, repeats FREQ=DAILY from 2026-12-27T09:00, posts what it prints, set up in main. Runs: "echo Hello". It\'s for: The open jobs.',
    );
    expect(
      (yield* Effect.flip(updateAutomation.run({ id, name: "Other" }, context))).message,
    ).toContain("schedule__update_script");
    yield* deleteScheduled.run({ id }, context);
    yield* Effect.forEach(due, makeScriptRunner());
    expect(yield* outcomes).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live(
  "runs a group's script in the group's folder, posts only there, and fixes it there",
  () =>
    inAGroup(({ chat, sam, modelAt }) =>
      Effect.gen(function* () {
        yield* setTo(sam, "locale.time_zone", "Etc/UTC");
        const before = chat.told(family).length;
        yield* setRules(modelAt, [
          { id: "did", match: { hasToolResult: true }, reply: [replies("It's set.")] },
          {
            id: "does",
            match: {},
            reply: [
              calling("workspace__write", {
                path: "report.sh",
                content: "echo '3 jobs open'",
              }),
              calling("schedule__create_script", {
                name: "Planner report",
                purpose: "The open jobs.",
                command: "sh report.sh",
                posts_output: true,
                at: "2099-01-01T09:00",
                repeats: "FREQ=DAILY",
              }),
            ],
          },
        ]);
        chat.says(accounts.sam, `@${username} set it up`, family);
        yield* until(() => chat.told(family).length > before);

        const comesDue = Effect.flatMap(Clock.currentTimeMillis, (now) =>
          inDatabase(sam, (database) =>
            database
              .prepare("update automations set enabled_at = 0, trigger = ?")
              .run(JSON.stringify({ kind: "time", start: now - 1000 })),
          ),
        );
        const [asked, inClub, toSam] = [
          (yield* calls(modelAt)).length,
          chat.told(club).length,
          chat.told(accounts.sam).length,
        ];
        yield* comesDue;
        yield* until(() => chat.told(family).at(-1) === "3 jobs open");
        expect((yield* calls(modelAt)).length).toBe(asked);

        yield* setRules(modelAt, [
          { id: "tells", match: {}, reply: [replies("Planner is down. I'll try again tomorrow.")] },
        ]);
        yield* inDatabase(sam, (database) =>
          database.prepare("update automations set command = 'echo Down >&2; exit 1'").run(),
        );
        yield* comesDue;
        yield* until(
          () => chat.told(family).at(-1) === "Planner is down. I'll try again tomorrow.",
        );
        const woken = JSON.stringify((yield* calls(modelAt)).slice(asked));
        expect(woken).toContain("This script you set up failed.");
        expect(woken).toContain("Down");
        expect(chat.told(club)).toHaveLength(inClub);
        expect(chat.told(accounts.sam)).toHaveLength(toSam);
      }),
    ),
  120_000,
);
