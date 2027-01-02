import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Ask, Connection, LumkinApi, ThreadOn, Waiting } from "@lumkin/api";
import { Appearance } from "@lumkin/api/appearance.ts";
import { ThreadEvent } from "@lumkin/api/events.ts";
import { Held } from "@lumkin/api/held.ts";
import { Id } from "@lumkin/api/ids.ts";
import { NewSignIn } from "@lumkin/api/login.ts";
import { ReleaseNotice } from "@lumkin/api/releases.ts";
import { withoutFinishedSteps } from "@lumkin/api/steps.ts";

import { latestHeld } from "#domain/held.ts";
import { latestTurns } from "#domain/thread.ts";
import { followColours } from "./follow-colours.ts";
import { followLanguage } from "./follow-language.ts";
import { keepConnected } from "./keep-connected.ts";
import { Updates } from "./updates.ts";

export const ThreadId = Schema.Union([Schema.Literal("main"), Id]);

const Thread = Schema.Struct({
  parent: Schema.NullOr(ThreadEvent),
  showSteps: Schema.Boolean,
  appearance: Appearance,
  earlier: Schema.NullOr(Schema.Int),
  readUpTo: Schema.NullOr(Schema.Int),
  events: Schema.Array(ThreadEvent),
  waiting: Schema.Array(Waiting),
  asks: Schema.Array(Ask),
  held: Schema.Array(Held),
  threads: Schema.Array(ThreadOn),
  browser: Schema.NullOr(Schema.Struct({ address: Schema.String, taken: Schema.Boolean })),
  connections: Schema.Array(Connection),
  newSignIns: Schema.Array(NewSignIn),
  release: Schema.NullOr(ReleaseNotice),
  updatedTo: Schema.NullOr(Schema.String),
  connected: Schema.Boolean,
});

export class ReadThread extends Query.StreamService<ReadThread>()("thread/ReadThread", {
  args: { thread: ThreadId },
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const { lettingGo, listen } = yield* Updates;

      return ({ thread: id }) =>
        Stream.suspend(() => {
          let thread: typeof Thread.Type = {
            parent: null,
            showSteps: false,
            appearance: { name: null, colours: null, worn: null },
            earlier: null,
            readUpTo: null,
            events: [],
            waiting: [],
            asks: [],
            held: [],
            threads: [],
            browser: null,
            connections: [],
            newSignIns: [],
            release: null,
            updatedTo: null,
            connected: false,
          };

          let answered = false;

          const readAll = lumkin.threads.read({ params: { id }, query: {} });

          const readLatest = Effect.suspend(() => {
            const last = thread.events.at(-1);

            return last === undefined
              ? readAll
              : Effect.flatMap(
                  lumkin.threads.read({ params: { id }, query: { after: last.seq } }),
                  (latest) =>
                    latest.showSteps && !thread.showSteps
                      ? readAll
                      : Effect.succeed({
                          ...latest,
                          earlier: thread.earlier,
                          events: [...thread.events, ...latest.events],
                          held: latestHeld(thread.held, latest.held),
                        }),
                );
          });

          const readNew = Effect.all([
            readLatest,
            lumkin.connections.list(),
            id === "main" ? lumkin.signIns.list() : Effect.succeed([]),
            id === "main" ? lumkin.release.read() : Effect.succeed(null),
          ]).pipe(
            Effect.map(([latest, connections, signIns, release]) => {
              const { release: before } = thread;
              const said = latest.events.at(-1)?.seq !== thread.events.at(-1)?.seq;
              const kept = release === null && !said ? thread.updatedTo : null;

              answered = true;
              followLanguage(latest.language);
              followColours(latest.appearance.colours);
              thread = {
                ...latest,
                events: latest.showSteps ? latest.events : withoutFinishedSteps(latest.events),
                connections,
                newSignIns: signIns.filter(({ unconfirmed }) => unconfirmed),
                release,
                updatedTo: release === null && before?.step === "updating" ? before.version : kept,
                connected: true,
              };
              return thread;
            }),
          );

          const letGo = Effect.sync(() => {
            thread = { ...thread, ...latestTurns(thread.events) };
            return thread;
          });

          const listening = listen.pipe(
            Stream.filter(
              (update) =>
                id === "main" || update.type !== "thread-changed" || update.threadId === id,
            ),
            Stream.map(() => readNew),
            Stream.merge(
              lettingGo.pipe(
                Stream.filter((each) => each === id),
                Stream.map(() => letGo),
              ),
              { haltStrategy: "left" },
            ),
            Stream.mapEffect((next) => next),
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
