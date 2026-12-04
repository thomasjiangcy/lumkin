import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Ask, Connections, LumkinApi, Waiting } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

const Thread = Schema.Struct({
  events: Schema.Array(PlainEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  connections: Connections,
  // False while the page can't reach Lumkin. It still has what it read before.
  connected: Schema.Boolean,
});

/**
 * The main thread, kept up to date: its events, the messages still waiting, what it asks the owner
 * to connect, and whether the model is connected. It reads them each time `/updates` says to, taking only the events after the last
 * it has. Connections are read with the thread, since a failed turn can mean a sign-in has lapsed.
 */
export class ReadMain extends Query.StreamService<ReadMain>()("conversation/ReadMain", {
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Stream.suspend(() => {
          let thread: typeof Thread.Type = {
            events: [],
            waiting: [],
            asks: [],
            connections: { model: { connected: true }, search: { connected: false } },
            connected: false,
          };
          let read = false;

          const readNew = Effect.suspend(() =>
            Effect.all([
              lumkin.threads.read({
                params: { id: "main" },
                query: { after: thread.events.at(-1)?.id ?? 0 },
              }),
              lumkin.connections.list(),
            ]),
          ).pipe(
            Effect.map(([{ events, waiting, asks }, connections]) => {
              read = true;
              thread = {
                events: [...thread.events, ...events],
                waiting,
                asks,
                connections,
                connected: true,
              };
              return thread;
            }),
          );

          // Only the main thread can change for now, so any thread that changed is read as main.
          const listening = Stream.unwrap(lumkin.updates.listen()).pipe(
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
