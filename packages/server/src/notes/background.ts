import { Cause, Clock, Duration, Effect, Layer, Option } from "effect";
import type { AiError } from "effect/ai";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { labelSpansWith } from "#model/span-labels.ts";
import { mostMessages, pause } from "./chat.ts";
import { skipStretch, writeNotes } from "./writer.ts";

const looksEvery = Duration.seconds(30);
const longestWait = Duration.hours(1);
const mostTries = 3;

export const quietThread = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const quietSince = (yield* Clock.currentTimeMillis) - pause;
  const [found] = yield* sql<{ readonly id: string }>`
    select threads.id from threads
    left join noted_threads on noted_threads.thread_id = threads.id
    join events on events.thread_id = threads.id
      and events.seq > coalesce(noted_threads.up_to, 0)
      and events.type = 'input'
      and events.data ->> 'automationId' is null
    where not exists (select 1 from automation_runs where thread_id = threads.id)
    and (
      select type from events where thread_id = threads.id order by seq desc limit 1
    ) = ${turnFinished}
    group by threads.id
    having max(events.created_at) <= ${quietSince} or count(*) >= ${mostMessages}
    order by min(events.seq) limit 1
  `;

  return found?.id;
});

const badAnswers: ReadonlySet<AiError.AiErrorReason["_tag"]> = new Set([
  "ContentPolicyError",
  "InvalidOutputError",
  "InvalidRequestError",
  "StructuredOutputError",
]);

type Tries = { readonly failed: number; readonly bad: number };

export const noTries: Tries = { failed: 0, bad: 0 };

const attempt = Effect.fnUntraced(function* (threadId: string) {
  const { current } = yield* Models;
  const model = yield* current;

  if (Option.isNone(model)) {
    return "no-model" as const;
  }

  return yield* writeNotes(threadId).pipe(
    Effect.provide(model.value.layer),
    Effect.provideService(CurrentThread, "notes"),
    labelSpansWith(threadId),
    Effect.as("wrote" as const),
    Effect.catchTags({
      AlreadyNoted: () => Effect.succeed("wrote" as const),
      AiError: ({ reason }) =>
        Effect.as(
          Effect.logWarning(`Couldn't write notes: ${reason._tag}`),
          badAnswers.has(reason._tag) ? ("bad-answer" as const) : ("no-answer" as const),
        ),
      TimeoutError: () =>
        Effect.as(
          Effect.logWarning("Couldn't write notes: no answer in time"),
          "no-answer" as const,
        ),
    }),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.as(Effect.logError("Couldn't write notes", cause), "no-answer" as const),
    ),
  );
});

export const writeNext = Effect.fnUntraced(function* (tries: Tries) {
  const threadId = yield* Effect.withTracerEnabled(quietThread(), false);
  const outcome = threadId === undefined ? "nothing" : yield* attempt(threadId);

  if (threadId === undefined || outcome === "nothing" || outcome === "no-model") {
    return { tries, wait: looksEvery };
  }
  if (outcome === "wrote") {
    return { tries: noTries, wait: Duration.zero };
  }
  const bad = tries.bad + (outcome === "bad-answer" ? 1 : 0);

  if (bad >= mostTries) {
    yield* skipStretch(threadId);
    yield* Effect.logWarning(`Skipped part of a thread after ${mostTries} tries`);

    return { tries: noTries, wait: Duration.zero };
  }
  const failed = tries.failed + 1;

  return {
    tries: { failed, bad },
    wait: Duration.min(Duration.minutes(2 ** (failed - 1)), longestWait),
  };
});

export const WriteNotes = Layer.effectDiscard(
  Effect.gen(function* () {
    let tries = noTries;

    for (;;) {
      const next = yield* writeNext(tries);

      tries = next.tries;
      yield* Effect.sleep(next.wait);
    }
  }).pipe(Effect.forkScoped),
);
