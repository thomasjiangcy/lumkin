import { randomUUID } from "node:crypto";

import { Cause, Data, Duration, Effect, Exit, Option, Order, Scope } from "effect";

import { SandboxRefused } from "#sandbox/sandboxes.ts";
import { canStart, type Startable } from "#sandbox/setup.ts";
import type { Snapshot } from "#snapshots/image.ts";
import { heldBy, type MachineCalls } from "./calls.ts";
import { allMachines, resourcesOf } from "./machines.ts";
import { Online } from "./online.ts";
import type { Resources } from "./resources.ts";

const longestWait = Duration.seconds(15);
const longestLastWait = Duration.minutes(1);
const hardlyBusy = 0.5;

export type WhyNot =
  | { readonly type: "offline"; readonly lastSeenAt: number }
  | { readonly type: "not-set-up"; readonly setup: Startable }
  | { readonly type: "no-answer" }
  | { readonly type: "full" }
  | { readonly type: "slow" }
  | { readonly type: "failed"; readonly because: string };

export type PassedOver = { readonly name: string; readonly why: WhyNot };

export class NoMachine extends Data.TaggedError("NoMachine")<{
  readonly passedOver: ReadonlyArray<PassedOver>;
}> {}

type Machine = Effect.Success<ReturnType<typeof allMachines>>[number];

type Fit = { readonly machine: Machine; readonly has: Resources };

const busyness = ({ has: { load, processors } }: Fit) => {
  const busy = load / processors;

  return busy < hardlyBusy ? 0 : busy;
};

const bestFirst = Order.combine(
  Order.mapInput(Order.Number, busyness),
  Order.mapInput(Order.flip(Order.Number), ({ has }: Fit) => has.memory.free),
);

const fitFor = Effect.fnUntraced(function* (machine: Machine, snapshot: Snapshot) {
  const not = (why: WhyNot) => Effect.fail<PassedOver>({ name: machine.name, why });

  if (!machine.online) {
    return yield* not({ type: "offline", lastSeenAt: machine.lastSeenAt });
  }
  if (!canStart(machine, snapshot)) {
    const { runs, images } = machine;

    return yield* not({ type: "not-set-up", setup: { runs, images } });
  }
  const has = yield* resourcesOf(machine.id);

  if (Option.isNone(has)) {
    return yield* not({ type: "no-answer" });
  }
  if (has.value.room === 0) {
    return yield* not({ type: "full" });
  }

  return { machine, has: has.value } satisfies Fit;
});

const refusal = (cause: Cause.Cause<unknown>): WhyNot => {
  const error = Cause.squash(cause);

  if (Cause.isTimeoutError(error)) {
    return { type: "slow" };
  }
  if (error instanceof SandboxRefused) {
    return error.why === "full" ? { type: "full" } : { type: "failed", because: error.message };
  }

  return { type: "no-answer" };
};

const openOn = Effect.fnUntraced(function* (
  calls: MachineCalls,
  snapshot: Snapshot,
  kept: boolean,
  wait: Duration.Duration,
) {
  const scope = yield* Scope.fork(yield* Effect.scope);

  const id = randomUUID();

  return yield* heldBy(calls.sandbox({ id, snapshot: snapshot.id, kept })).pipe(
    Effect.map(({ ended }) => ({ sandbox: id, ended })),
    Effect.timeout(wait),
    Scope.provide(scope),
    Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(scope, exit))),
    Effect.exit,
  );
});

export const openSandbox = Effect.fn("machines.openSandbox")(function* (
  snapshot: Snapshot,
  { kept = false }: { readonly kept?: boolean } = {},
) {
  const { callsTo } = yield* Online;
  const [fits, unfit] = yield* Effect.partition(
    yield* Effect.orDie(allMachines()),
    (machine) => fitFor(machine, snapshot),
    { concurrency: "unbounded" },
  );
  const passedOver = [...unfit];
  const candidates = fits.toSorted(bestFirst);

  for (const [turn, { machine }] of candidates.entries()) {
    const calls = yield* callsTo(machine.id);

    if (Option.isNone(calls)) {
      passedOver.push({ name: machine.name, why: { type: "no-answer" } });
      continue;
    }
    const opened = yield* openOn(
      calls.value,
      snapshot,
      kept,
      turn === candidates.length - 1 ? longestLastWait : longestWait,
    );

    if (Exit.isSuccess(opened)) {
      return {
        ...opened.value,
        calls: calls.value,
        machine: { id: machine.id, name: machine.name },
      };
    }
    const why = refusal(opened.cause);

    yield* Effect.logWarning("A machine didn't open a sandbox", opened.cause).pipe(
      Effect.annotateLogs({ machine: machine.id }),
    );
    passedOver.push({ name: machine.name, why });
  }

  return yield* new NoMachine({ passedOver });
});
