import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { Services } from "#releases/services.ts";
import { freePort } from "../../system/lumkin.ts";
import { eventually } from "../home.ts";

const main = fileURLToPath(new URL("../../../src/cli/main.ts", import.meta.url));

const onSystemd = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { find, start, stop } = yield* Services;
  const folder = realpathSync(yield* fs.makeTempDirectoryScoped());
  const program = join(folder, "lumkin");
  const port = yield* freePort;
  const unit = `lumkin-test-${randomUUID()}.service`;
  const units = join(process.env["XDG_RUNTIME_DIR"] ?? "", "systemd/user");
  const reload = Effect.sync(() => spawnSync("systemctl", ["--user", "daemon-reload"]));
  const health = `http://127.0.0.1:${port}/health`;

  yield* fs.copyFile(process.execPath, program);
  yield* fs.makeDirectory(units, { recursive: true });
  yield* Effect.addFinalizer(() =>
    Effect.ignore(
      Effect.all([stop(unit), fs.remove(join(units, unit), { force: true }), reload], {
        mode: "result",
      }),
    ),
  );
  yield* fs.writeFileString(
    join(units, unit),
    `[Service]
ExecStart=${program} ${main} serve
WorkingDirectory=${folder}
Environment=LUMKIN_DATA_DIR=data LUMKIN_PORT=${port} LUMKIN_URL=http://localhost:${port}
Environment=PATH=${process.env["PATH"] ?? ""}
`,
  );
  yield* reload;

  expect(yield* find(program)).toEqual([]);
  yield* start(unit);
  yield* eventually(Effect.tryPromise(() => fetch(health)));
  expect(yield* find(program)).toEqual([{ unit, data: join(folder, "data"), health }]);
  expect(yield* find(process.execPath)).not.toContainEqual(expect.objectContaining({ unit }));
  yield* stop(unit);
  expect(yield* find(program)).toEqual([]);
});

const withoutSystemd = Effect.gen(function* () {
  const { find } = yield* Services;

  expect(yield* find(process.execPath)).toEqual([]);
});

it.live("finds the systemd service that runs a program, if there is one", () =>
  (process.platform === "linux" ? onSystemd : withoutSystemd).pipe(
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
);
