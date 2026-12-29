import { Array, Data, Deferred, Duration, Effect, Schema } from "effect";
import { Socket } from "effect/socket";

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
  ]),
);

export const FromMachine = Schema.fromJsonString(Hello);

export class Dropped extends Data.TaggedError("Dropped")<{ readonly cause: unknown }> {}

const textDecoder = new TextDecoder();

const closed = new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: 1006 }) });

export const over = Effect.fnUntraced(function* <In, Out>(
  socket: Socket.Socket,
  incoming: Schema.Codec<In, string>,
  outgoing: Schema.Codec<Out, string>,
) {
  const dropped = Effect.mapError((cause: unknown) => new Dropped({ cause }));
  const { pull, upgrade } = yield* dropped(socket.reader);
  const writer = yield* socket.writer;
  const decode = Schema.decodeUnknownEffect(incoming);
  const encode = Schema.encodeEffect(outgoing);
  const gone = yield* Deferred.make<never, Dropped>();
  let early: ReadonlyArray<Uint8Array | string> = [];

  const frames = Effect.suspend(() => {
    const kept = early;
    early = [];

    return Array.isReadonlyArrayNonEmpty(kept) ? Effect.succeed(kept) : pull;
  }).pipe(Effect.timeout(silentFor), dropped);

  return {
    receive: Effect.gen(function* () {
      const [frame, ...rest] = yield* frames;
      early = rest;

      return yield* decode(typeof frame === "string" ? frame : textDecoder.decode(frame));
    }).pipe(dropped),
    send: (message: Out) => encode(message).pipe(Effect.flatMap(writer.write), dropped),
    calls: Socket.make({
      reader: Effect.succeed({
        pull: frames.pipe(
          Effect.tapError((error) => Deferred.fail(gone, error)),
          Effect.mapError(() => closed),
        ),
        upgrade,
      }),
      writer: Effect.succeed(writer),
    }),
    gone: Deferred.await(gone),
  };
});

export type Connection<In, Out> = Effect.Success<ReturnType<typeof over<In, Out>>>;
