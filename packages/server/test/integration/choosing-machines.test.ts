import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { Control } from "#control/control.ts";
import { openSandbox, type WhyNot } from "#machines/choosing.ts";
import { allMachines, share } from "#machines/machines.ts";
import { SandboxRefused } from "#sandbox/sandboxes.ts";
import { lumkinBase, type Snapshot } from "#snapshots/image.ts";
import { asBen, passing, TestServer } from "./machine-server.ts";
import { machine } from "./online-machine.ts";
import { imageOf, ready, setupWith } from "./sandbox-setup.ts";

const refusing = (why: SandboxRefused["why"], message: string) =>
  Effect.fail(new SandboxRefused({ why, message }));

it.live("opens a sandbox on the least busy machine, and deletes it when it's done with", () =>
  Effect.gen(function* () {
    yield* machine("busy", { load: 8, free: 30 });
    yield* machine("small", { load: 1, free: 5 });
    const roomy = yield* machine("roomy", { load: 1.5, free: 12 });
    yield* machine("full", { room: 0, free: 60 });
    yield* machine("new", { setup: setupWith([imageOf({ type: "building" })]), free: 60 });

    yield* Effect.scoped(
      Effect.gen(function* () {
        expect(yield* openSandbox(lumkinBase)).toMatchObject({
          machine: { name: "roomy" },
        });
        expect(yield* roomy.heard).toBe("asked");
        expect(roomy.wanted).toEqual([lumkinBase.id]);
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

    const opening = yield* Effect.forkScoped(openSandbox(lumkinBase));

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
    yield* machine("new", { setup: setupWith([imageOf({ type: "no-room" })]) });
    yield* machine("old", { setup: setupWith([imageOf(ready)], "virtualization") });
    yield* away.leave;
    yield* Effect.repeat(Effect.andThen(passing, allMachines()), {
      until: (all) => all.some(({ name, online }) => name === "away" && !online),
    });

    const { passedOver } = yield* Effect.flip(openSandbox(lumkinBase));
    const why: Record<string, WhyNot> = Object.fromEntries(
      passedOver.map(({ name, why }) => [name, why]),
    );

    expect(why).toEqual({
      away: { type: "offline", lastSeenAt: expect.any(Number) },
      broken: { type: "failed", because: "No such file" },
      full: { type: "full" },
      new: {
        type: "not-set-up",
        setup: {
          ...setupWith([]),
          images: [expect.objectContaining({ name: "lumkin-base", state: { type: "no-room" } })],
        },
      },
      old: {
        type: "not-set-up",
        setup: {
          ...setupWith([], "virtualization"),
          images: [expect.objectContaining({ name: "lumkin-base", state: ready })],
        },
      },
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("only asks machines that have the snapshot, and run its system", () =>
  Effect.gen(function* () {
    const dev: Snapshot = { id: randomUUID(), name: "lumkin-dev", os: "linux" };
    const control = yield* Control;

    yield* control`insert into snapshots ${control.insert({ ...dev, created_at: 0 })}`;
    const plain = yield* machine("plain", { free: 60 });
    yield* machine("coding", {
      setup: setupWith([imageOf(ready), imageOf(ready, dev.id)]),
    });
    const opened = yield* openSandbox(dev);

    expect(opened.machine.name).toBe("coding");
    expect(yield* plain.asks).toBe(0);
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
    const opening = yield* Effect.forkScoped(openSandbox(lumkinBase));

    yield* Deferred.await(asked);
    yield* leaving.leave;
    const { machine: chosen, ended } = yield* Fiber.join(opening);
    expect(chosen.name).toBe("next");

    yield* next.leave;
    yield* ended;
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live(
  "opens someone else's sandboxes only while the machine is shared, and lets them finish",
  () =>
    Effect.gen(function* () {
      const optiplex = yield* machine("optiplex");
      const [{ id } = { id: "" }] = yield* allMachines();
      const forBen = yield* asBen;
      const refused = Effect.flip(forBen(openSandbox(lumkinBase)));

      expect(yield* refused).toMatchObject({ passedOver: [] });
      yield* share(id, true);

      yield* Effect.scoped(
        Effect.gen(function* () {
          expect((yield* forBen(openSandbox(lumkinBase))).machine).toEqual({
            id,
            name: "Ana's optiplex",
          });
          expect(yield* optiplex.heard).toBe("asked");
          yield* share(id, false);

          expect(yield* refused).toMatchObject({ passedOver: [] });
          expect(yield* optiplex.asks).toBe(0);
        }),
      );
      expect(yield* optiplex.heard).toBe("deleted");
      expect((yield* Effect.scoped(openSandbox(lumkinBase))).machine.name).toBe("optiplex");
    }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
