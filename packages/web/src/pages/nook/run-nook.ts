import { Mount, UiSchema } from "@effect/ui";
import { Effect, Option, Queue, Schema, Semaphore, Stream } from "effect";

import { Id } from "@lumkin/api/ids.ts";
import type { ToNook } from "@lumkin/nook/messages.ts";
import { travel } from "@lumkin/nook/travel.ts";

import { addressOf, pathIn } from "./address.ts";
import { moved } from "./moving.ts";
import { NookServer } from "./server.ts";

const longestFailure = 2000;
const mostFailures = 5;
const longEnoughToAsk = "100 millis";
const longestWait = "5 seconds";

export const RunNookMessage = UiSchema.TaggedEnum({ HasAnswers: {} });

const FromNook = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready") }),
  Schema.Struct({
    type: Schema.Literal("call"),
    id: Schema.Int,
    name: Schema.String,
    input: Schema.Json,
  }),
  Schema.Struct({ type: Schema.Literal("go"), path: Schema.String }),
  Schema.Struct({ type: Schema.Literals(["hold", "release"]) }),
  Schema.Struct({ type: Schema.Literal("broke"), message: Schema.String }),
]);

const readMessage = Schema.decodeUnknownOption(FromNook);

export const RunNook = Mount.makeStream(
  "RunNook",
  { args: { id: Id, version: Schema.Int, times: Schema.Int } },
  (frame: HTMLIFrameElement, first, changes) =>
    Stream.callback<typeof RunNookMessage.Type, never, NookServer>(
      Effect.fnUntraced(function* (queue) {
        const server = yield* NookServer;
        const calling = yield* Semaphore.make(4);
        const { id } = first;
        let shown = first;
        let failures = 0;
        let asking = 0;

        const travelling = travel();

        const tell = (message: ToNook) => frame.contentWindow?.postMessage(message, "*");
        const showRoute = () =>
          tell({ type: "route", path: pathIn(id, location.pathname + location.search) });

        const answer = Effect.fnUntraced(function* (data: unknown) {
          const message = Option.getOrUndefined(readMessage(data));

          switch (message?.type) {
            case "ready":
              travelling.release();
              return showRoute();
            case "go": {
              const address = addressOf(id, message.path);

              if (address !== undefined) {
                yield* Effect.ignore(Effect.try(() => travelling.go(address)));
                tell({ type: "route", path: pathIn(id, address) });
                moved();
              }
              return;
            }
            case "hold":
            case "release":
              return yield* Effect.ignore(Effect.try(travelling[message.type]));
            case "call": {
              asking++;
              const answered = yield* calling
                .withPermit(
                  server.call(id, {
                    function: message.name,
                    input: message.input,
                    version: shown.version,
                  }),
                )
                .pipe(Effect.ensuring(Effect.sync(() => asking--)));

              return tell(
                "value" in answered
                  ? { type: "returned", id: message.id, value: answered.value }
                  : {
                      type: "refused",
                      id: message.id,
                      message: answered.refused,
                      field: answered.field,
                    },
              );
            }
            case "broke":
              if (failures++ < mostFailures) {
                yield* server.broke(id, message.message.slice(0, longestFailure));
              }
          }
        });

        yield* Stream.fromEventListener<PopStateEvent>(window, "popstate").pipe(
          Stream.runForEach(() => Effect.sync(showRoute)),
          Effect.forkScoped,
        );
        yield* changes.pipe(
          Stream.runForEach((next) =>
            Effect.sync(() => {
              if (next.version === shown.version && next.times !== shown.times) {
                tell({ type: "changed" });
              }
              shown = next;
            }),
          ),
          Effect.forkScoped,
        );
        yield* Stream.fromEventListener(frame, "load").pipe(
          Stream.runForEach(() =>
            Effect.sleep(longEnoughToAsk).pipe(
              Effect.repeat({ until: () => asking === 0 }),
              Effect.timeoutOption(longestWait),
              Effect.andThen(Queue.offer(queue, RunNookMessage.HasAnswers())),
            ),
          ),
          Effect.forkScoped,
        );
        yield* Stream.fromEventListener<MessageEvent>(window, "message").pipe(
          Stream.filter(({ source }) => source === frame.contentWindow),
          Stream.mapEffect(({ data }) => Effect.ignoreCause(answer(data)), {
            concurrency: "unbounded",
          }),
          Stream.runDrain,
        );
      }),
    ),
);
