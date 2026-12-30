import { constants, accessSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { Effect, FileSystem } from "effect";

import type { Wanted } from "#downloads.ts";
import { insideFolder } from "#sandbox/lumkin-inside.ts";
import type { Setup, WhyNot } from "#sandbox/setup.ts";
import { type Image, type ImageState, lumkinBase } from "#snapshots/image.ts";

const kvm = "/dev/kvm";

const obstacle = (): WhyNot | undefined => {
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? undefined : "system";
  }
  if (!existsSync(kvm)) {
    return "virtualization";
  }
  try {
    accessSync(kvm, constants.R_OK | constants.W_OK);

    return undefined;
  } catch {
    return "permission";
  }
};

export const runsHere = obstacle() === undefined;

export const ready: ImageState = { type: "ready", builtAt: 1, size: 1000 };

export const imageOf = (state: ImageState, snapshot = lumkinBase.id): Image => ({
  snapshot,
  format: "smolmachine",
  arch: process.arch,
  recipe: "recipe",
  state,
});

export const setupWith = (images: ReadonlyArray<Image>, why?: WhyNot): Setup => {
  const kind = { os: lumkinBase.os, arch: process.arch };

  return {
    runs: [why === undefined ? { ...kind, can: true } : { ...kind, can: false, why }],
    images,
  };
};

export const setupHere = (images: ReadonlyArray<Image>) => setupWith(images, obstacle());

export const downloads = Effect.gen(function* () {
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
    strip: 1,
  };

  return { smolvm, asked: () => asked };
});

export const putLumkinInside = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.makeDirectory(insideFolder(folder), { recursive: true });
  yield* fs.writeFileString(join(insideFolder(folder), "lumkin"), "");
});
