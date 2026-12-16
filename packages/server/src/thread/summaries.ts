import { Context, Effect, Layer } from "effect";

import type { Event } from "./events.ts";

export interface Summary {
  readonly data: Extract<Event, { type: "compacted" }>["data"];
  readonly after: number | undefined;
}

export class Summaries extends Context.Service<
  Summaries,
  {
    readonly prepare: <R>(
      threadId: number,
      summarise: Effect.Effect<Summary | undefined, never, R>,
    ) => Effect.Effect<void, never, R>;
    readonly take: (threadId: number) => Effect.Effect<Summary | undefined>;
  }
>()("lumkin/Summaries") {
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
