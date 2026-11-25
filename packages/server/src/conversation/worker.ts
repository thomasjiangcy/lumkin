import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { Claim } from "./claims.ts";
import { appendEvent, turnFinished } from "./events.ts";
import { takeInputs, waitingInputs } from "./inbox.ts";

/** "done" when the turn has nothing left to do, unless more input is waiting. */
export type Step<E, R> = (claim: Claim) => Effect.Effect<"continue" | "done", E, R>;

// One transaction, so that an input cannot arrive between checking and finishing.
const finishTurn = Effect.fn("worker.finishTurn")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const waiting = yield* waitingInputs(claim.conversationId);

      if (waiting.length === 0) {
        yield* appendEvent(claim, { type: turnFinished, data: null });
      }
    }),
  );
});

export const runIteration = Effect.fn("worker.iteration")(function* <E, R>(
  claim: Claim,
  step: Step<E, R>,
) {
  yield* takeInputs(claim);

  const outcome = yield* step(claim);

  if (outcome === "done") {
    yield* finishTurn(claim);
  }
});
