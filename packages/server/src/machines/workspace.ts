import { Cause, Deferred, Duration, Effect, Ref, Schedule } from "effect";

import { Environment } from "#environment/environment.ts";
import { reaching, workspaceOver } from "#environment/rpcs.ts";
import { Stopped } from "#programs.ts";
import { keptFor } from "#sandbox/keeping.ts";
import type { Snapshot } from "#sandbox/setup.ts";
import { workspaceFolder } from "#sandbox/workspace-inside.ts";
import { heldBy } from "./calls.ts";
import { openSandbox } from "./choosing.ts";
import { Online } from "./online.ts";

type Shape = typeof Environment.Service;

const lookAgainAfter = Duration.seconds(1);

export const startSandbox = Effect.fn("machines.startSandbox")(function* (snapshot: Snapshot) {
  const { machine, sandbox } = yield* openSandbox(snapshot, { kept: true });

  return { machine, sandbox: { id: sandbox, snapshot: snapshot.name } };
}, Effect.scoped);

export type Started = Effect.Success<ReturnType<typeof startSandbox>>;

const callsTo = (id: string) =>
  Effect.flatMap(Online, ({ callsTo }) => Effect.flatMap(callsTo(id), Effect.fromOption));

export const removeSandbox = Effect.fn("machines.removeSandbox")(function* ({
  machine,
  sandbox,
}: Started) {
  const { removeSandbox } = yield* callsTo(machine.id);

  yield* removeSandbox(sandbox);
}, Effect.exit);

export const workspaceOn = Effect.fn("machines.workspaceOn")(function* ({
  machine,
  sandbox,
}: Started) {
  const latest = yield* Ref.make(yield* Deferred.make<Shape, Stopped>());

  const held = callsTo(machine.id).pipe(
    Effect.flatMap((calls) =>
      Effect.map(heldBy(calls.holdSandbox(sandbox)), ({ ended }) => ({ calls, ended })),
    ),
    Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.fail(new Cause.NoSuchElementError())),
    Effect.retry({
      schedule: Schedule.spaced(lookAgainAfter),
      while: ({ _tag }) => _tag !== "Stopped",
    }),
    Effect.timeout(keptFor),
  );

  const untilItDrops = Effect.gen(function* () {
    const { calls, ended } = yield* held;
    const lost = yield* Deferred.make<never, Stopped>();

    yield* Deferred.succeed(
      yield* Ref.get(latest),
      workspaceOver(calls, Deferred.await(lost), { workspace: sandbox.id, cwd: workspaceFolder }),
    );
    yield* ended;
    yield* Ref.set(latest, yield* Deferred.make<Shape, Stopped>());
    yield* Deferred.fail(
      lost,
      new Stopped({ message: `Lost the connection to ${machine.name}, so this stopped.` }),
    );
  }).pipe(Effect.scoped);

  yield* Effect.forever(untilItDrops).pipe(
    Effect.catch(() =>
      Effect.flatMap(
        Ref.get(latest),
        Deferred.fail(
          new Stopped({
            message: `The sandbox on ${machine.name} is gone, with every file in it.`,
          }),
        ),
      ),
    ),
    Effect.forkScoped,
  );

  return Environment.of({
    cwd: workspaceFolder,
    ...reaching(Effect.flatMap(Ref.get(latest), Deferred.await)),
  });
});
