import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option, Stream } from "effect";
import { TestClock } from "effect/testing";

import { answerLumkin, callMachine } from "#machines/calls.ts";
import { baseFile, LumkinBase } from "#sandbox/lumkin-base.ts";
import { Asked } from "#sandbox/keeping.ts";
import { Sandboxes } from "#sandbox/sandboxes.ts";
import { insideFolder } from "#sandbox/lumkin-inside.ts";
import type { Setup } from "#sandbox/setup.ts";
import { isReady, lumkinBase } from "#snapshots/image.ts";
import { downloads, putLumkinInside, runsHere, setupHere } from "./sandbox-setup.ts";

it.live(
  "tells Lumkin what it has and whether it can run sandboxes, and builds nothing by being asked",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
      const machine = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });

      yield* machine
        .run((calls) => answerLumkin(calls, { leave: () => Effect.void }))
        .pipe(
          Effect.provide(Layer.provideMerge(Sandboxes.layerIn(folder), LumkinBase.layerIn(folder))),
          Effect.forkScoped,
        );

      const port = machine.address._tag === "InetAddressV4" ? machine.address.port : 0;
      const { resources, setup, openPage } = yield* callMachine(
        yield* NodeSocket.makeNet({ host: "127.0.0.1", port }),
      );
      const has = yield* resources();

      expect(yield* Stream.runHead(setup())).toEqual(Option.some(setupHere([])));
      expect(has.processors).toBeGreaterThan(0);
      expect(has.memory.free).toBeGreaterThan(0);
      expect(has.memory.free).toBeLessThanOrEqual(has.memory.total);
      expect(has.disk.free).toBeGreaterThan(0);
      expect(
        yield* Effect.flip(
          openPage({
            sandbox: "gone",
            page: { address: "https://example.com", timeZone: "UTC", locale: "en" },
          }),
        ),
      ).toMatchObject({ message: "That sandbox is gone." });
      expect(existsSync(folder)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const asked = (snapshot: string) => new Asked({ id: "one", snapshot });

const statesIn = (setup: Option.Option<Setup>) =>
  Option.getOrThrow(setup).images.map(({ state }) => state);

const failedDownload = {
  type: "failed",
  because: "Couldn't download SmolVM. The download answered 503.",
};
const ready = { type: "ready", builtAt: expect.any(Number), size: expect.any(Number) };

const settled = Effect.fnUntraced(function* <A, E, R>(
  look: Effect.Effect<A, E, R>,
  until: (seen: A) => boolean,
) {
  do {
    yield* Effect.promise(() => setTimeout(5));
  } while (!until(yield* look));
});

it.live("keeps trying to get ready by itself when it couldn't", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
    const { smolvm, asked } = yield* downloads;

    yield* putLumkinInside(folder);
    yield* Effect.gen(function* () {
      const { setups, keepReady } = yield* LumkinBase;
      const states = Effect.map(Stream.runHead(setups), statesIn);

      yield* keepReady;
      yield* keepReady;
      if (!runsHere) {
        expect(yield* states).toEqual([]);
        return;
      }
      for (const times of [1, 2, 3]) {
        yield* settled(states, ([state]) => state?.type === "failed" && asked() === times);
        expect(yield* states).toEqual([failedDownload]);
        yield* TestClock.adjust("5 minutes");
      }
    }).pipe(Effect.provide(LumkinBase.layerFrom(folder, smolvm)));
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);

it.live("clears up what an interrupted build left, and starts again if the base is lost", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
    const bases = join(folder, "bases");
    const building = join(folder, "building");
    const { smolvm, asked } = yield* downloads;

    yield* fs.makeDirectory(join(building, "state"), { recursive: true });
    yield* putLumkinInside(folder);
    yield* fs.makeDirectory(insideFolder(folder, "1.0.0"));
    yield* fs.makeDirectory(bases);
    yield* fs.writeFileString(join(bases, baseFile), "");
    yield* fs.writeFileString(join(bases, "lumkin-base-older.smolmachine"), "");

    yield* Effect.gen(function* () {
      const { setups, keepReady } = yield* LumkinBase;
      const states = Effect.map(Stream.runHead(setups), statesIn);

      yield* keepReady;
      if (!runsHere) {
        return;
      }
      yield* settled(fs.readDirectory(bases), (files) => files.length === 1);
      expect(yield* fs.readDirectory(bases)).toEqual([baseFile]);
      expect(yield* fs.exists(building)).toBe(false);
      yield* settled(fs.exists(insideFolder(folder, "1.0.0")), (there) => !there);
      expect(yield* states).toEqual([ready]);
      expect(asked()).toBe(0);

      yield* fs.remove(join(bases, baseFile));
      yield* TestClock.adjust("1 hour");
      yield* settled(states, () => asked() === 1);
    }).pipe(Effect.provide(LumkinBase.layerFrom(folder, smolvm)));
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);

it.live("builds the base again once it's a week old, and keeps the old one when it can't", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
    const base = join(folder, "bases", baseFile);
    const { smolvm, asked } = yield* downloads;

    yield* putLumkinInside(folder);
    yield* fs.makeDirectory(join(folder, "bases"));
    yield* fs.writeFileString(base, "old");
    yield* TestClock.setTime(Option.getOrThrow((yield* fs.stat(base)).mtime).getTime());

    yield* Effect.gen(function* () {
      const { setups, keepReady } = yield* LumkinBase;
      const states = Effect.map(Stream.runHead(setups), statesIn);
      const waitFor = (time: "6 days" | "25 hours" | "2 hours") =>
        Effect.andThen(
          TestClock.adjust(time),
          Effect.promise(() => setTimeout(200)),
        );

      yield* keepReady;
      if (!runsHere) {
        return;
      }
      yield* waitFor("6 days");
      expect(asked()).toBe(0);
      yield* waitFor("25 hours");
      yield* settled(states, () => asked() === 1);
      yield* waitFor("2 hours");
      expect(asked()).toBe(1);
      yield* waitFor("25 hours");
      yield* settled(states, (all) => asked() === 2 && all[1]?.type === "failed");

      expect(yield* states).toEqual([ready, failedDownload]);
      expect(yield* fs.readFileString(base)).toBe("old");
    }).pipe(Effect.provide(LumkinBase.layerFrom(folder, smolvm)));
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);

it.live("clears sandboxes left behind, and keeps its room when one can't be opened", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
    const running = join(folder, "running");
    const { smolvm } = yield* downloads;

    yield* fs.makeDirectory(join(running, "1.0.0"), { recursive: true });
    yield* fs.makeDirectory(join(folder, "bases"));

    yield* Effect.gen(function* () {
      const { setups, keepReady } = yield* LumkinBase;
      const { room, open } = yield* Sandboxes;
      const states = Effect.map(Stream.runHead(setups), statesIn);

      expect(yield* fs.exists(running)).toBe(false);
      expect(yield* room).toBe(0);
      expect(yield* Effect.flip(open(asked(lumkinBase.id)))).toMatchObject({ why: "not-ready" });
      if (!runsHere) {
        return;
      }
      yield* fs.writeFileString(join(folder, "bases", baseFile), "");
      yield* putLumkinInside(folder);
      yield* keepReady;
      yield* settled(states, (all) => all.some((state) => isReady({ state })));

      expect(yield* Effect.flip(Effect.scoped(open(asked("lumkin-dev"))))).toMatchObject({
        why: "not-ready",
        message: "It doesn't have that snapshot ready.",
      });

      const before = yield* room;

      for (const _ of Array.from({ length: 6 })) {
        expect(yield* Effect.flip(Effect.scoped(open(asked(lumkinBase.id))))).toMatchObject({
          why: before === 0 ? "full" : "failed",
        });
      }
    }).pipe(
      Effect.provide(
        Layer.provideMerge(Sandboxes.layerIn(folder), LumkinBase.layerFrom(folder, smolvm)),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);

it.live("doesn't download anything for a Lumkin that was never released", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
    const { smolvm, asked } = yield* downloads;

    yield* Effect.gen(function* () {
      const { setups, keepReady } = yield* LumkinBase;
      const states = Effect.map(Stream.runHead(setups), statesIn);

      yield* keepReady;
      if (!runsHere) {
        return;
      }
      yield* settled(states, ([state]) => state?.type === "failed");
      expect(yield* states).toEqual([
        { type: "failed", because: `There's no Linux build of Lumkin dev for ${process.arch}.` },
      ]);
      expect(asked()).toBe(0);
    }).pipe(Effect.provide(LumkinBase.layerFrom(folder, smolvm)));
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);
