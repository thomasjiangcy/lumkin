import { Context, Effect, Layer } from "effect";

import type { Event } from "./events.ts";

/** A summary made ahead of time, ready to become a `compacted` event. */
export interface Summary {
  readonly data: Extract<Event, { type: "compacted" }>["data"];
  /** The latest `compacted` event when it was started, if any. Another since makes it stale. */
  readonly after: number | undefined;
}

/**
 * Summaries made in the background, held until the worker on their thread takes them in, at a
 * point where the log can take a `compacted` event. Only in memory: one lost to a restart is made
 * again.
 */
export class Summaries extends Context.Service<
  Summaries,
  {
    /** Runs `summarise` in the background, unless the thread already has one running or held. */
    readonly prepare: <R>(
      threadId: number,
      summarise: Effect.Effect<Summary | undefined, never, R>,
    ) => Effect.Effect<void, never, R>;
    /** The thread's summary, if one is ready. It's no longer held after. */
    readonly take: (threadId: number) => Effect.Effect<Summary | undefined>;
  }
>()("lumkin/Summaries") {
  /** Held here, and run until the workers stop. */
  static readonly layerMemory = Layer.effect(
    Summaries,
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const running = new Set<number>();
      const ready = new Map<number, Summary>();

      return {
        prepare: (threadId, summarise) =>
          Effect.suspend(() => {
            if (running.has(threadId) || ready.has(threadId)) {
              return Effect.void;
            }

            running.add(threadId);

            return summarise.pipe(
              Effect.tap((summary) =>
                Effect.sync(() => {
                  if (summary !== undefined) {
                    ready.set(threadId, summary);
                  }
                }),
              ),
              Effect.ensuring(Effect.sync(() => running.delete(threadId))),
              Effect.forkIn(scope),
              Effect.asVoid,
            );
          }),
        take: (threadId) =>
          Effect.sync(() => {
            const summary = ready.get(threadId);
            ready.delete(threadId);
            return summary;
          }),
      };
    }),
  );
}
