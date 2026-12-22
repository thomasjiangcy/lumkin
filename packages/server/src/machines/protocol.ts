import { Data, Duration, Effect, Schema } from "effect";
import type { Socket } from "effect/socket";

export const path = "/machines/connect";
export const pingEvery = Duration.seconds(20);
export const silentFor = Duration.seconds(50);

const Fact = Schema.NonEmptyString.check(Schema.isMaxLength(200));

export const Facts = Schema.Struct({
  version: Fact,
  os: Schema.Literals(["macos", "linux", "windows"]),
  osVersion: Fact,
  arch: Schema.Literals(["arm64", "x64"]),
});

export const Hello = Schema.Struct({
  type: Schema.Literal("hello"),
  publicKey: Schema.String,
  signature: Schema.String,
  facts: Facts,
  join: Schema.optionalKey(Schema.Struct({ code: Schema.String, hostName: Fact })),
});

export const Refusal = Schema.Literals(["signature", "code", "unknown", "removed"]);

export const Admission = Schema.Union([
  Schema.Struct({ type: Schema.Literal("welcome"), name: Schema.String }),
  Schema.Struct({ type: Schema.Literal("update"), version: Schema.String }),
  Schema.Struct({ type: Schema.Literal("refused"), reason: Refusal }),
]);

export const FromLumkin = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ type: Schema.Literal("challenge"), challenge: Schema.String }),
    ...Admission.members,
    Schema.Struct({ type: Schema.Literal("ping") }),
    Schema.Struct({ type: Schema.Literal("replaced") }),
    Schema.Struct({ type: Schema.Literal("removed") }),
  ]),
);

export const FromMachine = Schema.fromJsonString(
  Schema.Union([Hello, Schema.Struct({ type: Schema.Literal("pong") })]),
);

export class Dropped extends Data.TaggedError("Dropped")<{ readonly cause: unknown }> {}

const textDecoder = new TextDecoder();

export const over = Effect.fnUntraced(function* <In, Out>(
  socket: Socket.Socket,
  incoming: Schema.Codec<In, string>,
  outgoing: Schema.Codec<Out, string>,
) {
  const dropped = Effect.mapError((cause: unknown) => new Dropped({ cause }));
  const reader = yield* dropped(socket.reader);
  const { write } = yield* socket.writer;
  const decode = Schema.decodeUnknownEffect(incoming);
  const encode = Schema.encodeEffect(outgoing);

  return {
    receive: reader.pull.pipe(
      Effect.flatMap(
        Effect.forEach((frame) =>
          decode(typeof frame === "string" ? frame : textDecoder.decode(frame)),
        ),
      ),
      dropped,
    ),
    send: (message: Out) => encode(message).pipe(Effect.flatMap(write), dropped),
  };
});
