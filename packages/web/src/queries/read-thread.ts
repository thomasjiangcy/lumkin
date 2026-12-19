import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Ask, Connection, LumkinApi, Settings, ThreadOn, Waiting } from "@lumkin/api";
import { ThreadEvent } from "@lumkin/api/events.ts";

import { keepConnected } from "./keep-connected.ts";

export const ThreadId = Schema.Union([Schema.Literal("main"), Schema.Int]);

const Thread = Schema.Struct({
  parent: Schema.NullOr(ThreadEvent),
  firstEventId: Schema.NullOr(Schema.Int),
  readUpTo: Schema.NullOr(Schema.Int),
  events: Schema.Array(ThreadEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  threads: Schema.Array(ThreadOn),
  connections: Schema.Array(Connection),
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
            parent: null,
            firstEventId: null,
            readUpTo: null,
            events: [],
            waiting: [],
            asks: [],
            threads: [],
            connections: [],
            settings: {
              "ui.show_steps": false,
              "model.provider": "",
              "model.name": "",
              "model.reasoning_effort": "",
            },
            connected: false,
          };

          let answered = false;

          const readNew = Effect.suspend(() => {
            const last = thread.events.at(-1);

            return Effect.all([
              lumkin.threads.read({
                params: { id },
                query: last === undefined ? {} : { after: last.id },
              }),
              lumkin.connections.list(),
              lumkin.settings.read(),
            ]);
          }).pipe(
            Effect.map(([latest, connections, settings]) => {
              answered = true;
              thread = {
                ...latest,
                events: [...thread.events, ...latest.events],
                connections,
                settings,
                connected: true,
              };
              return thread;
            }),
          );

          const listening = Stream.unwrap(lumkin.updates.listen()).pipe(
            Stream.filter(
              (update) =>
                id === "main" || update.type !== "thread-changed" || update.threadId === id,
            ),
            Stream.mapEffect(() => readNew),
          );

          const lost = Stream.suspend(() => {
            const dropped = answered;
            answered = false;
            if (dropped || !thread.connected) {
              return Stream.empty;
            }
            thread = { ...thread, connected: false };
            return Stream.make(thread);
          });

          return listening.pipe(
            Stream.catchTag("Unauthorized", () =>
              Stream.fromEffect(Effect.sync(() => location.replace("/sign-in"))).pipe(
                Stream.drain,
                Stream.concat(Stream.never),
              ),
            ),
            Stream.catchCause(() => Stream.empty),
            Stream.concat(lost),
            keepConnected,
          );
        });
    }),
  );
}
