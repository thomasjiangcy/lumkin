import { Effect, Exit, Option, Queue, Scope, Stream } from "effect";

import type { Browser } from "#browser/running.ts";
import { answerWith, MachineRpcs } from "#machines/calls.ts";
import { newKey } from "#machines/keys.ts";
import { allMachines } from "#machines/machines.ts";
import type { LumkinBaseState } from "#sandbox/lumkin-base.ts";
import type { SandboxRefused } from "#sandbox/sandboxes.ts";
import { greet, newJoinCode, passing } from "./machine-server.ts";

const gigabyte = 1000 ** 3;

const noBrowser: Browser = { open: () => Effect.never, act: () => Effect.never };

export const machine = Effect.fnUntraced(function* (
  name: string,
  about: {
    readonly setup?: LumkinBaseState;
    readonly room?: number;
    readonly load?: number;
    readonly free?: number;
    readonly browser?: Browser;
    readonly opens?: Effect.Effect<string, SandboxRefused>;
  } = {},
) {
  const {
    setup = { type: "ready" },
    room = 1,
    load = 0,
    free = 8,
    browser = noBrowser,
    opens,
  } = about;
  const heard = yield* Queue.unbounded<"asked" | "deleted">();
  const connection = yield* Scope.fork(yield* Effect.scope);
  const { code } = yield* newJoinCode;
  const { calls } = yield* greet(newKey(), { join: { code, hostName: name } }).pipe(
    Scope.provide(connection),
  );
  const sandbox = Effect.acquireRelease(Queue.offer(heard, "asked"), () =>
    Queue.offer(heard, "deleted"),
  ).pipe(Effect.andThen(opens ?? Effect.succeed("sandbox-1")));

  yield* answerWith(
    calls,
    MachineRpcs.toLayer({
      leave: () => Effect.void,
      openPage: ({ page }) => browser.open(page),
      actOnPage: ({ steps }) => browser.act(steps),
      setup: () => Stream.concat(Stream.succeed(setup), Stream.never),
      resources: () =>
        Effect.succeed({
          room,
          load,
          processors: 4,
          memory: { free: free * gigabyte, total: 16 * gigabyte },
          disk: { free: 100 * gigabyte },
        }),
      sandbox: () => Stream.scoped(Stream.concat(Stream.fromEffect(sandbox), Stream.never)),
    }),
  ).pipe(Effect.forkIn(connection));
  yield* Effect.repeat(Effect.andThen(passing, allMachines()), {
    until: (all) => all.some((each) => each.name === name && Option.isSome(each.setup)),
  });

  return {
    heard: Queue.take(heard),
    asks: Queue.size(heard),
    leave: Scope.close(connection, Exit.void),
  };
});
