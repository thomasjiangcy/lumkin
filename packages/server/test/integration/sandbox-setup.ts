import { constants, accessSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { Effect } from "effect";

import type { Wanted } from "#downloads.ts";
import type { LumkinBaseState } from "#sandbox/lumkin-base.ts";

const kvm = "/dev/kvm";

export const expected = (): LumkinBaseState => {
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
  };

  return { smolvm, asked: () => asked };
});
