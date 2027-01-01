import { Context, Duration, Effect, Fiber, FiberHandle, Option, type Scope } from "effect";

import type { RegisteredTool } from "#tools/registry.ts";
import { type Call, endCalls, inParallel, runCall } from "./calls.ts";
import type { Claim } from "./claims.ts";
import { completeWaiting } from "./incomplete.ts";
import { hasWrittenAgain } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";

const grace = Duration.seconds(2);

interface RunningCall {
  readonly fiber: Fiber.Fiber<void, unknown>;
  readonly inOrder: boolean;
}

export class Running extends Context.Service<
  Running,
  {
    readonly scope: Scope.Scope;
    readonly calls: Map<string, RunningCall>;
    readonly unstarted: Set<string>;
    readonly completing: FiberHandle.FiberHandle<void, unknown>;
  }
>()("lumkin/Running") {
  static readonly make = Effect.gen(function* () {
    return Running.of({
      scope: yield* Effect.scope,
      calls: new Map(),
      unstarted: new Set(),
      completing: yield* FiberHandle.make<void, unknown>(),
    });
  });
}

export const isCompleting = Effect.flatMap(Running, ({ completing }) =>
  Effect.map(FiberHandle.get(completing), Option.isSome),
);

export const completeMessages = Effect.fnUntraced(function* (threadId: string) {
  const { completing } = yield* Running;
  const begun = yield* FiberHandle.get(completing);

  if (Option.isSome(begun)) {
    yield* Fiber.join(begun.value);
  }
  yield* Fiber.join(yield* FiberHandle.run(completing, completeWaiting(threadId)));
});

export const untilTheyWrite = Effect.fn("thread.untilTheyWrite")(function* (threadId: string) {
  const { nextWake } = yield* Wakeup;

  for (;;) {
    const woken = yield* nextWake;

    if (yield* hasWrittenAgain(threadId)) {
      return yield* completeMessages(threadId);
    }
    yield* woken;
  }
});

export const startCalls = Effect.fnUntraced(function* (
  claim: Claim,
  chosen: ReadonlyArray<Call>,
  tools: ReadonlyArray<RegisteredTool>,
) {
  const { scope, calls, unstarted } = yield* Running;
  const inOrder = !inParallel(chosen, tools);
  const before = inOrder
    ? [...calls.values()].flatMap((call) => (call.inOrder ? [call.fiber] : []))
    : [];

  for (const call of chosen) {
    const earlier = [...before];

    unstarted.add(call.id);

    const fiber = yield* Fiber.joinAll(earlier).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          unstarted.delete(call.id) ? runCall(claim, call, tools) : Effect.interrupt,
        ),
      ),
      Effect.asVoid,
      Effect.tapError((error) => Effect.logWarning("Couldn't record what a tool did", error)),
      Effect.ensuring(Effect.sync(() => calls.delete(call.id))),
      Effect.forkIn(scope),
    );

    calls.set(call.id, { fiber, inOrder });
    if (inOrder) {
      before.push(fiber);
    }
  }
});

const holdBackUnstarted = Effect.fnUntraced(function* (claim: Claim) {
  const { calls, unstarted } = yield* Running;
  const held = [...unstarted];

  unstarted.clear();
  yield* Fiber.interruptAll(held.flatMap((id) => calls.get(id)?.fiber ?? []));
  yield* endCalls(
    claim,
    held.map((id) => ({ id, why: "wroteAgain" })),
  );
});

const untilDone = Effect.fnUntraced(function* (chosen: ReadonlyArray<Call>) {
  const { calls } = yield* Running;

  yield* chosen.length > 0
    ? Fiber.joinAll(chosen.flatMap(({ id }) => calls.get(id)?.fiber ?? []))
    : Effect.raceAllFirst([...calls.values()].map(({ fiber }) => Fiber.join(fiber)));
});

export const untilDoneOrTheyWrite = Effect.fnUntraced(function* (
  claim: Claim,
  chosen: ReadonlyArray<Call>,
) {
  yield* Effect.raceFirst(
    untilDone(chosen),
    Effect.andThen(Effect.sleep(grace), untilTheyWrite(claim.threadId)),
  );
  yield* holdBackUnstarted(claim);
});

export const untilAllDone = Effect.gen(function* () {
  const { calls } = yield* Running;

  yield* Fiber.awaitAll([...calls.values()].map(({ fiber }) => fiber));
});
