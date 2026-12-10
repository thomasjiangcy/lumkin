import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Ask, Connections, LumkinApi, Settings, ThreadOn, Waiting } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

/** Main, or a thread by its id. */
export const ThreadId = Schema.Union([Schema.Literal("main"), Schema.Int]);

const Thread = Schema.Struct({
  // The message in main a thread is on. Nothing, for main.
  parentEventId: Schema.NullOr(Schema.Int),
  // The last event the owner has seen in it. Nothing, before they've seen any.
  readUpTo: Schema.NullOr(Schema.Int),
  events: Schema.Array(PlainEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  // The threads on its messages, in their order. Only main has any.
  threads: Schema.Array(ThreadOn),
  connections: Connections,
  settings: Settings,
  // False while the page can't reach Lumkin. It still has what it read before.
  connected: Schema.Boolean,
});

/**
 * A thread, kept up to date: its events, the messages still waiting, what it asks the owner to
 * connect, and whether the model is connected. It reads them each time `/updates` says the thread
 * changed, taking only the events after the last it has. Main is read on every update, since its
 * threads hang off it. Connections are read with the thread, since a failed turn can mean a sign-in
 * has lapsed, and so are the owner's settings, which say how it's shown.
 */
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
            connections: { model: { connected: true }, search: { connected: false } },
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

          // Without a read to show, there's nothing to say about the connection either.
          const lost = Effect.sync(() => (thread = { ...thread, connected: false })).pipe(
            Stream.fromEffect,
            Stream.filter(() => read),
          );

          return listening.pipe(
            // The session has ended, so the owner signs in again.
            Stream.catchTag("Unauthorized", () =>
              Stream.fromEffect(Effect.sync(() => location.replace("/sign-in"))).pipe(
                Stream.drain,
                Stream.concat(Stream.never),
              ),
            ),
            // Lost or never reached: say so, wait a moment, and listen again.
            Stream.catchCause(() => Stream.empty),
            Stream.concat(lost),
            Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep("2 seconds")))),
            Stream.forever,
          );
        });
    }),
  );
}
