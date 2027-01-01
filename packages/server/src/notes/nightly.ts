import { Duration, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { combineNotes, notesToCombine, setReadTogether } from "./combine.ts";
import { attempt, waitAfter } from "./quiet.ts";
import { notesToSeparate, separateNotes, setReadAlone } from "./separate.ts";
import { notesToCheck, setChecked, tidyNotes } from "./tidy.ts";
import { embedNotes } from "./vectors.ts";

const looksEvery = Duration.minutes(10);

const mainThread = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () => sql`select id from threads where main = 1`,
  });

  return (yield* find(undefined)).id;
});

const nextWork = Effect.gen(function* () {
  const unread = yield* notesToSeparate();

  if (unread.length > 0) {
    return {
      name: "separate-notes",
      does: "separate notes",
      work: (threadId: string) => separateNotes(threadId, unread),
      giveUp: setReadAlone(unread.map(({ id }) => id)),
    };
  }
  const unchecked = yield* notesToCheck();

  if (unchecked.length > 0) {
    return {
      name: "tidy-notes",
      does: "tidy notes",
      work: (threadId: string) => tidyNotes(threadId, unchecked),
      giveUp: setChecked(unchecked),
    };
  }
  const apart = yield* notesToCombine();

  return apart.length === 0
    ? undefined
    : {
        name: "combine-notes",
        does: "combine notes",
        work: (threadId: string) => combineNotes(threadId, apart),
        giveUp: setReadTogether(apart.map(({ id }) => id)),
      };
});

export const nightlyNext = Effect.fnUntraced(function* (failed: number) {
  yield* embedNotes().pipe(
    Effect.timeout("10 seconds"),
    Effect.ignore,
    Effect.withTracerEnabled(false),
  );
  const next = yield* Effect.withTracerEnabled(nextWork, false);

  if (next === undefined) {
    return { failed: 0, wait: looksEvery };
  }

  switch (yield* attempt(next, yield* mainThread)) {
    case "no-model":
      return { failed: 0, wait: looksEvery };
    case "no-answer":
      return { failed: failed + 1, wait: waitAfter(failed + 1) };
    case "bad-answer":
    case "refused":
      yield* next.giveUp;
      return { failed: 0, wait: Duration.zero };
    case "done":
      return { failed: 0, wait: Duration.zero };
  }
});

export const NightlyNotes = Layer.effectDiscard(
  Effect.gen(function* () {
    let failed = 0;

    for (;;) {
      const next = yield* nightlyNext(failed);

      failed = next.failed;
      yield* Effect.sleep(next.wait);
    }
  }).pipe(Effect.forkScoped),
);
