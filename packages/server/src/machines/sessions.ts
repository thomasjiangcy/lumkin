import { type Cause, Context, Effect, Layer, Option, Scope } from "effect";

import type { Card } from "./join-codes.ts";
import { admit, seen } from "./machines.ts";
import { Online } from "./online.ts";
import {
  type Dropped,
  type FromLumkin,
  type FromMachine,
  type Hello,
  pingEvery,
  silentFor,
} from "./protocol.ts";

interface MachineSocket {
  readonly receive: Effect.Effect<ReadonlyArray<typeof FromMachine.Type>, Dropped>;
  readonly send: (message: typeof FromLumkin.Type) => Effect.Effect<void, Dropped>;
}

const serve = Effect.fn("machines.serve")(function* (
  socket: MachineSocket,
  hello: typeof Hello.Type,
  card?: Card,
) {
  const { id, admission } = yield* Effect.orDie(admit(hello, card));

  yield* socket.send(admission);
  if (Option.isNone(id)) {
    return;
  }

  const machine = id.value;
  const { enter } = yield* Online;
  const ended = yield* enter(machine);
  const ping = Effect.andThen(Effect.sleep(pingEvery), socket.send({ type: "ping" }));

  yield* Effect.logInfo("A machine connected").pipe(Effect.annotateLogs({ machine }));
  yield* Effect.raceAllFirst([
    Effect.forever(Effect.timeout(socket.receive, silentFor)),
    Effect.forever(ping),
    Effect.flatMap(ended, (type) => socket.send({ type })),
  ]).pipe(
    Effect.ensuring(
      Effect.andThen(
        Effect.orDie(seen(machine)),
        Effect.logInfo("A machine disconnected").pipe(Effect.annotateLogs({ machine })),
      ),
    ),
  );
});

export class MachineSessions extends Context.Service<
  MachineSessions,
  {
    readonly serve: (
      socket: MachineSocket,
      hello: typeof Hello.Type,
      card?: Card,
    ) => Effect.Effect<void, Dropped | Cause.TimeoutError, Scope.Scope>;
  }
>()("lumkin/machines/MachineSessions") {
  static readonly layer = Layer.effect(
    MachineSessions,
    Effect.gen(function* () {
      const context = Context.omit(Scope.Scope)(
        yield* Effect.context<Effect.Services<ReturnType<typeof serve>>>(),
      );

      return {
        serve: (socket, hello, card) => serve(socket, hello, card).pipe(Effect.provide(context)),
      };
    }),
  );
}
