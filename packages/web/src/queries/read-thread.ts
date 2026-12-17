import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Ask, Connections, LumkinApi, Settings, ThreadOn, Waiting } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

export const ThreadId = Schema.Union([Schema.Literal("main"), Schema.Int]);

const Thread = Schema.Struct({
  parentEventId: Schema.NullOr(Schema.Int),
  readUpTo: Schema.NullOr(Schema.Int),
  events: Schema.Array(PlainEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  threads: Schema.Array(ThreadOn),
  connections: Connections,
  settings: Settings,
  connected: Schema.Boolean,
});

export class ReadThread extends Query.StreamService<ReadThread>()("thread/ReadThread", {
  args: { thread: ThreadId },
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread: id }) =>
        Stream.suspend(() => {
          let thread: typeof Thread.Type = {
            parentEventId: null,
            readUpTo: null,
            events: [],
            waiting: [],
            asks: [],
            threads: [],
            connections: {
              model: { connected: true, refused: null },
              search: { connected: false },
              telegram: { bot: null, started: false, refused: false },
            },
            settings: {
              "ui.show_steps": false,
              "model.provider": "",
              "model.name": "",
              "model.reasoning_effort": "",
            },
            connected: false,
          };
          let read = false;

          const readNew = Effect.suspend(() =>
            Effect.all([
              lumkin.threads.read({
                params: { id },
                query: { after: thread.events.at(-1)?.id ?? 0 },
              }),
              lumkin.connections.list(),
              lumkin.settings.read(),
            ]),
          ).pipe(
            Effect.map(
              ([
                { parentEventId, readUpTo, events, waiting, asks, threads },
                connections,
                settings,
              ]) => {
                read = true;
                thread = {
                  parentEventId,
                  readUpTo,
                  events: [...thread.events, ...events],
                  waiting,
                  asks,
                  threads,
                  connections,
                  settings,
                  connected: true,
                };
                return thread;
              },
            ),
          );

          const listening = Stream.unwrap(lumkin.updates.listen()).pipe(
            Stream.filter(
              (update) =>
                id === "main" || update.type !== "thread-changed" || update.threadId === id,
            ),
            Stream.mapEffect(() => readNew),
          );

          const lost = Effect.sync(() => (thread = { ...thread, connected: false })).pipe(
            Stream.fromEffect,
            Stream.filter(() => read),
          );

          return listening.pipe(
            Stream.catchTag("Unauthorized", () =>
              Stream.fromEffect(Effect.sync(() => location.replace("/sign-in"))).pipe(
                Stream.drain,
                Stream.concat(Stream.never),
              ),
            ),
            Stream.catchCause(() => Stream.empty),
            Stream.concat(lost),
            Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep("2 seconds")))),
            Stream.forever,
          );
        });
    }),
  );
}
