import { constants, accessSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { TestClock } from "effect/testing";

import type { Wanted } from "#downloads.ts";
import { answerLumkin, callMachine } from "#machines/calls.ts";
import { baseFile, LumkinBase, type LumkinBaseState } from "#sandbox/lumkin-base.ts";

const kvm = "/dev/kvm";

const expected = (): LumkinBaseState => {
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? { type: "absent" } : { type: "cannot", why: "system" };
  }
  if (!existsSync(kvm)) {
    return { type: "cannot", why: "virtualization" };
  }
  try {
    accessSync(kvm, constants.R_OK | constants.W_OK);

    return { type: "absent" };
  } catch {
    return { type: "cannot", why: "permission" };
  }
};

it.live(
  "tells Lumkin what it has and whether it can run sandboxes, and builds nothing by being asked",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
      const machine = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });

      yield* machine
        .run((calls) => answerLumkin(calls, { leave: () => Effect.void }))
        .pipe(Effect.provide(LumkinBase.layerIn(folder)), Effect.forkScoped);

      const port = machine.address._tag === "InetAddressV4" ? machine.address.port : 0;
      const { resources } = yield* callMachine(
        yield* NodeSocket.makeNet({ host: "127.0.0.1", port }),
      );
      const has = yield* resources();

      expect(has.lumkinBase).toEqual(expected());
      expect(has.processors).toBeGreaterThan(0);
      expect(has.memory.free).toBeGreaterThan(0);
      expect(has.memory.free).toBeLessThanOrEqual(has.memory.total);
      expect(has.disk.free).toBeGreaterThan(0);
      expect(existsSync(folder)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const downloads = Effect.gen(function* () {
  let asked = 0;
  const server = yield* Effect.acquireRelease(
    Effect.callback<ReturnType<typeof createServer>>((resume) => {
      const server = createServer((_, response) => {
        asked += 1;
        response.writeHead(503).end();
      });

      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.sync(() => server.close()),
  );
  const { port }: AddressInfo = JSON.parse(JSON.stringify(server.address()));
  const smolvm: Wanted = {
    url: `http://127.0.0.1:${port}/smolvm.tar.gz`,
    name: "smolvm",
    checksum: "0".repeat(64),
    size: 1,
    packed: "tar.gz",
  };

  return { smolvm, asked: () => asked };
});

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

    yield* Effect.gen(function* () {
      const { state, keepReady } = yield* LumkinBase;

      yield* keepReady;
      yield* keepReady;
      if (expected().type === "cannot") {
        expect(yield* state).toEqual(expected());
        return;
      }
      for (const times of [1, 2, 3]) {
        yield* settled(state, ({ type }) => type === "cannot" && asked() === times);
        expect(yield* state).toEqual({ type: "cannot", why: "failed" });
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
    yield* fs.makeDirectory(bases);
    yield* fs.writeFileString(join(bases, baseFile), "");
    yield* fs.writeFileString(join(bases, "lumkin-base-older.smolmachine"), "");

    yield* Effect.gen(function* () {
      const { state, keepReady } = yield* LumkinBase;

      yield* keepReady;
      if (expected().type === "cannot") {
        return;
      }
      yield* settled(fs.readDirectory(bases), (files) => files.length === 1);
      expect(yield* fs.readDirectory(bases)).toEqual([baseFile]);
      expect(yield* fs.exists(building)).toBe(false);
      expect(yield* state).toEqual({ type: "ready" });
      expect(asked()).toBe(0);

      yield* fs.remove(join(bases, baseFile));
      yield* TestClock.adjust("1 hour");
      yield* settled(state, () => asked() === 1);
    }).pipe(Effect.provide(LumkinBase.layerFrom(folder, smolvm)));
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, TestClock.layer()])),
);
