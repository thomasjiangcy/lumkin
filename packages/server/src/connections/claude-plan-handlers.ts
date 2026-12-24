import { Duration, Effect, Option, Schema, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { Socket } from "effect/socket";

import { MemberApi } from "@lumkin/api";
import { ClaudeCode } from "#claude-code/program.ts";
import { publicUrl } from "#login/public-url.ts";
import { updatesWhileSignedIn } from "#login/while-signed-in.ts";
import { modelConnected } from "#model/connector.ts";
import { ClaudePlan } from "./claude-plan.ts";

const signInLasts = Duration.minutes(10);
const textDecoder = new TextDecoder();
const decodeFromPage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ input: Schema.String }),
      Schema.Struct({ columns: Schema.Int, rows: Schema.Int }),
    ]),
  ),
);

export const ClaudePlanHandlers = HttpApiBuilder.group(
  MemberApi,
  "claudePlan",
  Effect.fn(function* (handlers) {
    const claudePlan = yield* ClaudePlan;
    const claudeCode = yield* ClaudeCode;
    const { origin } = yield* publicUrl;

    const signInOver = (socket: Socket.Socket, size: { columns: number; rows: number }) =>
      Effect.gen(function* () {
        const reader = yield* socket.reader;
        const { write } = yield* socket.writer;
        const started = yield* Effect.exit(claudeCode.signIn(size));
        if (started._tag === "Failure") {
          yield* Effect.logWarning("Couldn't start signing in to Claude Code", started.cause);
          return yield* write(new Socket.CloseEvent(4000));
        }
        const terminal = started.value;
        const fromPage = reader.pull.pipe(
          Effect.flatMap((chunks) =>
            Effect.forEach(chunks, (chunk) => {
              const message = decodeFromPage(
                typeof chunk === "string" ? chunk : textDecoder.decode(chunk),
              );
              return Option.match(message, {
                onNone: () => Effect.void,
                onSome: (message) =>
                  "input" in message
                    ? terminal.write(message.input)
                    : terminal.resize(message.columns, message.rows),
              });
            }),
          ),
          Effect.forever,
        );
        const toPage = Stream.runForEach(terminal.output, write);
        const signedOut = Stream.runDrain(yield* updatesWhileSignedIn);

        yield* Effect.raceAllFirst([toPage, fromPage, signedOut]).pipe(
          Effect.timeoutOption(signInLasts),
          Effect.ignore,
        );
        yield* write(new Socket.CloseEvent(1000));
      }).pipe(Effect.ignore, Effect.withSpan("claudeCode.signInSocket"));

    return handlers
      .handle("status", () =>
        claudeCode.status.pipe(
          Effect.catchTag("ClaudeCodeUnavailable", ({ message }) =>
            Effect.andThen(
              Effect.logWarning(`Couldn't check Claude Code: ${message}`),
              Effect.fail(new HttpApiError.ServiceUnavailable()),
            ),
          ),
        ),
      )
      .handle("startDownload", () =>
        claudeCode.startDownload.pipe(
          Effect.catchTag("ClaudeCodeUnavailable", ({ message }) =>
            Effect.andThen(
              Effect.logWarning(`Couldn't check Claude Code: ${message}`),
              Effect.fail(new HttpApiError.ServiceUnavailable()),
            ),
          ),
        ),
      )
      .handle("cancelDownload", () => claudeCode.cancelDownload)
      .handleRaw("signIn", ({ query }) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          if (request.headers["origin"] !== origin) {
            return HttpServerResponse.empty({ status: 403 });
          }
          const socket = yield* request.upgrade;

          yield* signInOver(socket, query).pipe(Effect.scoped);

          return HttpServerResponse.empty();
        }).pipe(Effect.orDie),
      )
      .handle("connect", ({ payload }) =>
        claudePlan
          .connect(payload)
          .pipe(Effect.andThen(modelConnected("claude_plan")), Effect.orDie),
      );
  }),
);
