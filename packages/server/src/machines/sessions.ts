import { Context, Duration, Effect, Layer, Option, Scope } from "effect";

import { callMachine } from "./calls.ts";
import type { Card } from "./join-codes.ts";
import { admit, seen } from "./machines.ts";
import { Online } from "./online.ts";
import type { Connection, Dropped, FromLumkin, Hello } from "./protocol.ts";

type MachineSocket = Connection<typeof Hello.Type, typeof FromLumkin.Type>;

const longestLeaving = Duration.seconds(5);
const settled = Duration.minutes(1);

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
  const calls = yield* callMachine(socket.calls);
  const ended = yield* enter(machine, calls);

  yield* Effect.logInfo("A machine connected").pipe(Effect.annotateLogs({ machine }));
  yield* calls.prepareLumkinBase().pipe(Effect.delay(settled), Effect.ignore, Effect.forkScoped);
  yield* Effect.raceFirst(
    socket.gone,
    Effect.flatMap(ended, (why) =>
      Effect.ignore(Effect.timeout(calls.leave({ why }), longestLeaving)),
    ),
  ).pipe(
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
    ) => Effect.Effect<void, Dropped, Scope.Scope>;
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
