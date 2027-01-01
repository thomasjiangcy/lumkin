import { Cause, Context, Deferred, Effect, Exit, Layer, Option, Schema, Semaphore } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { text } from "#tools/tool.ts";
import { hasReplied, openCalls } from "./calls.ts";
import { type Claim, claimThread, releaseClaim } from "./claims.ts";
import { appendInTransaction, eventsThisTurn, threadChanged } from "./events.ts";
import { recordRows, waitingInputs } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";

export const stoppedResult = "Stopped before it finished.";

export type Held = {
  readonly claim: Claim;
  readonly stopped: Deferred.Deferred<void>;
  readonly waiting: Set<string>;
};

export class Stops extends Context.Service<
  Stops,
  {
    readonly oneAtATime: Semaphore.Semaphore;
    readonly working: Map<string, Held>;
  }
>()("lumkin/Stops") {}

export const toWorkers = Layer.effect(
  Stops,
  Effect.map(Semaphore.make(1), (oneAtATime) => ({
    oneAtATime,
    working: new Map<string, Held>(),
  })),
);

const wasHandedOff = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({ handedOff: Schema.Int }),
    execute: (id) => sql`select handed_off as handedOff from threads where id = ${id}`,
  });

  return (yield* find(threadId)).handedOff === 1;
});

const endStopped = Effect.fn("stops.end")(function* (claim: Claim, waiting: ReadonlySet<string>) {
  const sql = yield* SqlClient.SqlClient;
  const { threadId } = claim;

  const ended = yield* sql.withTransaction(
    Effect.gen(function* () {
      const events = yield* eventsThisTurn(threadId);
      const last = events.at(-1);
      const betweenTurns =
        last === undefined ? !(yield* wasHandedOff(threadId)) : last.type === turnFinished;

      if (betweenTurns || hasReplied(last)) {
        const inputs = (yield* waitingInputs(threadId)).filter(({ id }) => waiting.has(id));

        if (betweenTurns && inputs.length === 0) {
          return false;
        }

        yield* recordRows(claim, inputs);
      }

      for (const { id: toolCallId } of openCalls(events).filter(({ started }) => started)) {
        yield* appendInTransaction(claim, {
          type: "tool-finished",
          data: { toolCallId, content: text(stoppedResult), isError: true, stopped: true },
        });
      }

      yield* appendInTransaction(claim, { type: turnFinished, data: { reason: "stopped" } });

      return true;
    }),
  );

  if (ended) {
    yield* threadChanged(threadId);
  }

  return ended;
});

export const stopThread = Effect.fn("stops.stop")(function* (threadId: string) {
  const { oneAtATime, working } = yield* Stops;
  const { wake } = yield* Wakeup;

  return yield* oneAtATime.withPermit(
    Effect.gen(function* () {
      const waiting = (yield* waitingInputs(threadId)).map(({ id }) => id);
      const held = working.get(threadId);

      if (held !== undefined) {
        waiting.forEach((id) => held.waiting.add(id));
        yield* Deferred.succeed(held.stopped, undefined);

        return true;
      }

      return yield* Effect.acquireUseRelease(
        claimThread(threadId),
        Option.match({
          onNone: () => Effect.succeed(false),
          onSome: (claim) => endStopped(claim, new Set(waiting)),
        }),
        Option.match({
          onNone: () => Effect.void,
          onSome: (claim) => Effect.andThen(releaseClaim(claim), wake),
        }),
      );
    }),
  );
});

export const takeThread = Effect.fnUntraced(function* (withModel: boolean) {
  const { oneAtATime, working } = yield* Stops;

  return yield* oneAtATime.withPermit(
    Effect.gen(function* () {
      const claim = yield* claimThread(undefined, withModel);

      if (Option.isNone(claim)) {
        return Option.none<Held>();
      }
      const held = {
        claim: claim.value,
        stopped: yield* Deferred.make<void>(),
        waiting: new Set<string>(),
      };
      working.set(claim.value.threadId, held);

      return Option.some<Held>(held);
    }),
  );
});

export const letGo = Effect.fnUntraced(function* (held: Held, exit: Exit.Exit<unknown, unknown>) {
  const { oneAtATime, working } = yield* Stops;
  const { claim, stopped, waiting } = held;

  yield* oneAtATime.withPermit(
    Effect.gen(function* () {
      const wasStopped = yield* Deferred.isDone(stopped);

      if (wasStopped) {
        yield* endStopped(claim, waiting);
      }
      if (wasStopped || Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
        yield* Effect.withTracerEnabled(releaseClaim(claim), false);
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (working.get(claim.threadId) === held) {
            working.delete(claim.threadId);
          }
        }),
      ),
    ),
  );
});
