import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Option, Queue, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";

import { answerWith, MachineRpcs } from "#machines/calls.ts";
import { openSandbox, type WhyNot } from "#machines/choosing.ts";
import { newKey } from "#machines/keys.ts";
import { allMachines } from "#machines/machines.ts";
import type { LumkinBaseState } from "#sandbox/lumkin-base.ts";
import { SandboxRefused } from "#sandbox/sandboxes.ts";
import { greet, newJoinCode, passing, TestServer } from "./machine-server.ts";

const gigabyte = 1000 ** 3;

const machine = Effect.fnUntraced(function* (
  name: string,
  about: {
    readonly setup?: LumkinBaseState;
    readonly room?: number;
    readonly load?: number;
    readonly free?: number;
    readonly opens?: Effect.Effect<string, SandboxRefused>;
  } = {},
) {
  const { setup = { type: "ready" }, room = 1, load = 0, free = 8, opens } = about;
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
      openPage: () => Effect.never,
      actOnPage: () => Effect.never,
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

  return { heard: Queue.take(heard), leave: Scope.close(connection, Exit.void) };
});

const refusing = (why: SandboxRefused["why"], message: string) =>
  Effect.fail(new SandboxRefused({ why, message }));

it.live("opens a sandbox on the least busy machine, and deletes it when it's done with", () =>
  Effect.gen(function* () {
    yield* machine("busy", { load: 8, free: 30 });
    yield* machine("small", { load: 1, free: 5 });
    const roomy = yield* machine("roomy", { load: 1.5, free: 12 });
    yield* machine("full", { room: 0, free: 60 });
    yield* machine("new", { setup: { type: "preparing" }, free: 60 });

    yield* Effect.scoped(
      Effect.gen(function* () {
        expect(yield* openSandbox()).toMatchObject({
          sandbox: "sandbox-1",
          machine: { name: "roomy" },
        });
        expect(yield* roomy.heard).toBe("asked");
      }),
    );
    expect(yield* roomy.heard).toBe("deleted");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("goes to the next machine when one refuses or takes too long", () =>
  Effect.gen(function* () {
    yield* machine("refuses", { free: 40, opens: refusing("full", "It has no room for another.") });
    const slow = yield* machine("slow", { free: 30, opens: Effect.never });
    yield* machine("works", { free: 20 });

    const opening = yield* Effect.forkScoped(openSandbox());

    expect(yield* slow.heard).toBe("asked");
    yield* TestClock.adjust("15 seconds");
    expect(yield* slow.heard).toBe("deleted");
    expect((yield* Fiber.join(opening)).machine.name).toBe("works");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("says why each machine couldn't", () =>
  Effect.gen(function* () {
    const away = yield* machine("away");
    yield* machine("broken", { opens: refusing("failed", "No such file") });
    yield* machine("full", { room: 0 });
    yield* machine("new", { setup: { type: "cannot", why: "room" } });
    yield* away.leave;
    yield* Effect.repeat(Effect.andThen(passing, allMachines()), {
      until: (all) => all.some(({ name, online }) => name === "away" && !online),
    });

    const { passedOver } = yield* Effect.flip(openSandbox());
    const why: Record<string, WhyNot> = Object.fromEntries(
      passedOver.map(({ name, why }) => [name, why]),
    );

    expect(why).toEqual({
      away: { type: "offline", lastSeenAt: expect.any(Number) },
      broken: { type: "failed", because: "No such file" },
      full: { type: "full" },
      new: { type: "not-set-up", setup: Option.some({ type: "cannot", why: "room" }) },
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("notices a machine leaving, before and after its sandbox is open", () =>
  Effect.gen(function* () {
    const asked = yield* Deferred.make<void>();
    const leaving = yield* machine("leaving", {
      free: 40,
      opens: Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
    });
    const next = yield* machine("next");
    const opening = yield* Effect.forkScoped(openSandbox());

    yield* Deferred.await(asked);
    yield* leaving.leave;
    const { machine: chosen, ended } = yield* Fiber.join(opening);
    expect(chosen.name).toBe("next");

    yield* next.leave;
    yield* ended;
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
