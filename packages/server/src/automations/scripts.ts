import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";

import { Cause, Clock, DateTime, Duration, Effect, Option, Schedule, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { ScriptFailed } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { Draining } from "#draining.ts";
import { Environment, run, type RunResult } from "#environment/environment.ts";
import { Environments } from "#environment/environments.ts";
import { literally } from "#external/markdown.ts";
import { placeFor } from "#notifications/place.ts";
import { ownersZone } from "#settings.ts";
import { addToQueue, addToQueueOnce } from "#thread/queue.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { type Automation, changed, dueIn, keptAutomations } from "./automations.ts";

export const longestRun = Duration.minutes(4);
export const mostPrinted = 20_000;
const mostTold = 4000;
const day = Duration.toMillis("1 day");

type Outcome =
  | { readonly printed: string }
  | Pick<typeof ScriptFailed.Type, "problem" | "exitCode" | "output">;

interface Due {
  readonly automation: Pick<Automation, "id" | "threadId">;
  readonly command: string;
  readonly postsOutput: boolean;
  readonly dueAt: number;
}

const tidied = (text: string) => stripVTControlCharacters(text).replaceAll("\r\n", "\n").trimEnd();

const outcomeOf = (
  { exitCode, timedOut, stdout, stderr }: RunResult,
  postsOutput: boolean,
): Outcome => {
  const printed = tidied(stdout);
  const output = [printed, tidied(stderr)].join("\n").trim().slice(-mostTold);

  if (timedOut) {
    return { problem: "too-long", output };
  }
  if (exitCode !== 0) {
    return { problem: "error", output, ...(exitCode === undefined ? {} : { exitCode }) };
  }
  if (!postsOutput) {
    return { printed: "" };
  }
  return printed.length > mostPrinted ? { problem: "too-much", output } : { printed };
};

const claim = Effect.fnUntraced(function* ({ automation, dueAt }: Due) {
  const sql = yield* SqlClient.SqlClient;
  const runId = randomUUID();
  const now = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ lastWorked: Schema.NullOr(Schema.Int) }),
    execute: () => sql`
      insert into automation_runs (id, automation_id, due_at, outcome, created_at)
      select ${runId}, id, ${dueAt}, 'running', ${now} from automations
      where id = ${automation.id} and deleted_at is null and enabled_at is not null
        and not exists (select 1 from automation_runs
          where automation_id = ${automation.id} and outcome = 'running')
      on conflict do nothing
      returning (select max(created_at) from automation_runs
        where automation_id = ${automation.id} and outcome = 'worked') as lastWorked
    `,
  });

  return Option.map(yield* insert(undefined), ({ lastWorked }) => ({ runId, lastWorked }));
});

const Ran = Schema.Struct({
  automationId: Id,
  name: Schema.String,
  instructions: Schema.String,
  command: Schema.String,
  postsOutput: Schema.BooleanFromBit,
  home: Id,
  deleted: Schema.BooleanFromBit,
  lastWorked: Schema.NullOr(Schema.Int),
});

const settle = Effect.fn("scripts.settle")(function* (runId: string, outcome: Outcome) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Ran,
    execute: (id) => sql`
      select automations.id as automationId, automations.name, automations.instructions,
        automations.command, automations.posts_output as postsOutput,
        automations.thread_id as home,
        automations.deleted_at is not null as deleted,
        (select max(worked.created_at) from automation_runs as worked
          where worked.automation_id = automations.id and worked.outcome = 'worked') as lastWorked
      from automation_runs join automations on automations.id = automation_runs.automation_id
      where automation_runs.id = ${id}
    `,
  });

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const { home, deleted, lastWorked, name, automationId, ...script } = yield* find(runId);
      const place = yield* placeFor(home);
      const blocked = yield* sql`
        select 1 from external_threads where thread_id = ${place} and blocked_at is not null
      `;

      yield* sql`
        update automation_runs set outcome = ${"printed" in outcome ? "worked" : "failed"}
        where id = ${runId}
      `;
      if (deleted || blocked.length > 0) {
        return;
      }
      if (!("printed" in outcome)) {
        return yield* addToQueueOnce(
          `script-failed:${automationId}:${lastWorked ?? 0}:${Math.floor(now / day)}`,
          place,
          { kind: "script-failed", data: { automationId, name, ...script, ...outcome } },
        );
      }
      if (outcome.printed.trim() !== "") {
        yield* addToQueue(place, {
          kind: "notice",
          data: {
            automationId,
            name,
            content: [{ type: "text", text: literally(outcome.printed) }],
          },
        });
      }
    }),
  );
  yield* wake;
});

const cutOff = (why: string): Outcome => ({ problem: "cut-off", output: why.slice(-mostTold) });

const triesToSettle = { schedule: Schedule.spaced("2 seconds"), times: 30 };
const waitsForSandbox = { schedule: Schedule.spaced("5 seconds"), times: 60 };

const runScript = Effect.fn("scripts.run")(function* (script: Due) {
  const { forThread } = yield* Environments;
  const { mustFinish } = yield* Draining;
  const environment = yield* forThread(script.automation.threadId);
  const running = (command: string, env: Readonly<Record<string, string>>) =>
    run(command, { timeout: longestRun, env, maxOutputBytes: mostPrinted * 5 }).pipe(
      Effect.provideService(Environment, environment),
    );

  yield* running("true", {}).pipe(Effect.retry(waitsForSandbox), Effect.ignore);

  yield* mustFinish(
    Effect.gen(function* () {
      const claimed = yield* claim(script);

      if (Option.isNone(claimed)) {
        return;
      }
      const { runId, lastWorked } = claimed.value;
      const outcome = yield* running(
        script.command,
        lastWorked === null
          ? {}
          : { LAST_RUN_AT: DateTime.formatIso(DateTime.makeUnsafe(lastWorked)) },
      ).pipe(
        Effect.map((result) => outcomeOf(result, script.postsOutput)),
        Effect.catch(({ message }) => Effect.succeed(cutOff(message))),
        Effect.catchDefect((defect) =>
          Effect.as(
            Effect.logError("A script failed unexpectedly", Cause.die(defect)),
            cutOff("It failed unexpectedly."),
          ),
        ),
      );

      yield* settle(runId, outcome).pipe(Effect.retry(triesToSettle));
    }),
  );
});

export const settleCutOff = Effect.fn("scripts.settleCutOff")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cut = yield* sql<{ readonly id: string }>`
    select id from automation_runs where outcome = 'running'
  `;

  for (const { id } of cut) {
    yield* settle(id, cutOff("Lumkin stopped while it was running."));
  }
});

export const dueScripts = Effect.fn("scripts.due")(function* () {
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownersZone;

  return (yield* keptAutomations()).flatMap((automation): ReadonlyArray<Due> => {
    const { command, postsOutput, running, audience, blocked } = automation;
    const { due } = dueIn(automation, zone, now);

    return command === null ||
      postsOutput === null ||
      due === undefined ||
      running ||
      (audience === "shared" && blocked)
      ? []
      : [{ automation, command, postsOutput, dueAt: due }];
  });
});

export const makeScriptRunner = () => {
  const starting = new Set<string>();

  return (script: Due) => {
    const { id } = script.automation;

    return Effect.suspend(() => {
      if (starting.has(id)) {
        return Effect.void;
      }
      starting.add(id);

      return Effect.ensuring(
        runScript(script),
        Effect.sync(() => starting.delete(id)),
      ).pipe(Effect.andThen(changed));
    }).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) => Effect.logWarning(`Could not run script ${id}`, cause),
      ),
    );
  };
};
