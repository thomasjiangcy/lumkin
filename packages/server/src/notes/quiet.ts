import { Cause, Clock, Data, Duration, Effect, Layer, Option } from "effect";
import { AiError } from "effect/ai";
import { SqlClient } from "effect/sql";

import { classifyError, CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { labelSpansWith } from "#model/span-labels.ts";
import { mostMessages, pause } from "#thread/chat.ts";
import { isWorking } from "#thread/states.ts";

const looksEvery = Duration.seconds(30);
const longestWait = Duration.hours(1);
const mostTries = 3;

export const quietThread = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const quietSince = (yield* Clock.currentTimeMillis) - pause;
  const [found] = yield* sql<{ readonly id: string }>`
    select threads.id from threads
    left join noted_threads on noted_threads.thread_id = threads.id
    cross join events on events.thread_id = threads.id
      and events.seq > coalesce(noted_threads.up_to, 0)
      and events.type = 'input'
      and events.data ->> 'automationId' is null
    where not exists (select 1 from automation_runs where thread_id = threads.id)
    and not exists (select 1 from nook_builds where thread_id = threads.id)
    and not ${sql.literal(isWorking("threads.id"))}
    group by threads.id
    having max(events.created_at) <= ${quietSince} or count(*) >= ${mostMessages}
    order by min(events.seq) limit 1
  `;

  return found?.id;
});

export const setDone = Effect.fnUntraced(function* (threadId: string, upTo: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into noted_threads ${sql.insert({ thread_id: threadId, up_to: upTo })}
    on conflict (thread_id) do update set up_to = excluded.up_to
  `;
});

export const doneUpTo = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly upTo: number }>`
    select up_to as upTo from noted_threads where thread_id = ${threadId}
  `;

  return found?.upTo ?? 0;
});

const badAnswers: ReadonlySet<AiError.AiErrorReason["_tag"]> = new Set([
  "InvalidOutputError",
  "InvalidRequestError",
  "StructuredOutputError",
]);

type Tries = { readonly failed: number; readonly bad: number };

export const noTries: Tries = { failed: 0, bad: 0 };

interface QuietWork<R> {
  readonly name: string;
  readonly does: string;
  readonly work: (threadId: string) => Effect.Effect<void, unknown, R>;
  readonly giveUp: (threadId: string) => Effect.Effect<void, unknown, SqlClient.SqlClient>;
}

export class AlreadyDone extends Data.TaggedError("AlreadyDone") {}

const outcomeOf = (does: string, cause: Cause.Cause<unknown>) => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));

  if (error instanceof AlreadyDone) {
    return Effect.succeed("done" as const);
  }
  if (AiError.isAiError(error)) {
    const { _tag } = error.reason;

    return Effect.logWarning(`Couldn't ${does}: ${_tag}`).pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.map((now) =>
        classifyError(error, now).kind === "refused"
          ? ("refused" as const)
          : badAnswers.has(_tag)
            ? ("bad-answer" as const)
            : ("no-answer" as const),
      ),
    );
  }

  return Effect.as(
    Cause.isTimeoutError(error)
      ? Effect.logWarning(`Couldn't ${does}: no answer in time`)
      : Effect.logError(`Couldn't ${does}`, cause),
    "no-answer" as const,
  );
};

export const attempt = Effect.fnUntraced(function* <R>(
  { name, does, work }: Pick<QuietWork<R>, "name" | "does" | "work">,
  threadId: string,
) {
  const { current } = yield* Models;
  const model = yield* current;

  if (Option.isNone(model)) {
    return "no-model" as const;
  }

  return yield* work(threadId).pipe(
    Effect.provide(model.value.layer),
    Effect.provideService(CurrentThread, name),
    labelSpansWith(threadId),
    Effect.as("done" as const),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : outcomeOf(does, cause),
    ),
  );
});

export const waitAfter = (failed: number) =>
  Duration.min(Duration.minutes(2 ** (failed - 1)), longestWait);

export const workNext = Effect.fnUntraced(function* <R>(quietWork: QuietWork<R>, tries: Tries) {
  const { does, giveUp } = quietWork;
  const threadId = yield* Effect.withTracerEnabled(quietThread(), false);
  const outcome = threadId === undefined ? "nothing" : yield* attempt(quietWork, threadId);

  if (threadId === undefined || outcome === "nothing" || outcome === "no-model") {
    return { tries, wait: looksEvery };
  }
  if (outcome === "done") {
    return { tries: noTries, wait: Duration.zero };
  }
  const bad = tries.bad + (outcome === "bad-answer" ? 1 : 0);

  if (outcome === "refused" || bad >= mostTries) {
    yield* giveUp(threadId);
    yield* Effect.logWarning(`Gave up trying to ${does} for part of a thread`);

    return { tries: noTries, wait: Duration.zero };
  }
  const failed = tries.failed + 1;

  return {
    tries: { failed, bad },
    wait: waitAfter(failed),
  };
});

export const workInQuietThreads = <R>(quietWork: QuietWork<R>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      let tries = noTries;

      for (;;) {
        const next = yield* workNext(quietWork, tries);

        tries = next.tries;
        yield* Effect.sleep(next.wait);
      }
    }).pipe(Effect.forkScoped),
  );
