import { constants, accessSync, existsSync } from "node:fs";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { answerLumkin, callMachine } from "#machines/calls.ts";
import { LumkinBase, type LumkinBaseState } from "#sandbox/lumkin-base.ts";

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
  "tells Lumkin what it has and whether it can run sandboxes, and builds nothing until it's asked",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");
      const machine = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });

      yield* machine
        .run((calls) => answerLumkin(calls, { leave: () => Effect.void }))
        .pipe(Effect.provide(LumkinBase.layerIn(folder)), Effect.forkScoped);

      const port = machine.address._tag === "InetAddressV4" ? machine.address.port : 0;
      const { resources, prepareLumkinBase } = yield* callMachine(
        yield* NodeSocket.makeNet({ host: "127.0.0.1", port }),
      );
      const state = expected();

      const has = yield* resources();

      expect(has.lumkinBase).toEqual(state);
      expect(has.processors).toBeGreaterThan(0);
      expect(has.memory.free).toBeGreaterThan(0);
      expect(has.memory.free).toBeLessThanOrEqual(has.memory.total);
      expect(has.disk.free).toBeGreaterThan(0);
      if (state.type === "cannot") {
        expect(yield* prepareLumkinBase()).toEqual(state);
      }
      expect(existsSync(folder)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
