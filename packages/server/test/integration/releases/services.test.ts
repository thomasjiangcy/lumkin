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

const drainsOnSystemd = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { drain, start, stop } = yield* Services;
  const folder = realpathSync(yield* fs.makeTempDirectoryScoped());
  const said = join(folder, "said");
  const unit = `lumkin-test-${randomUUID()}.service`;
  const units = join(process.env["XDG_RUNTIME_DIR"] ?? "", "systemd/user");
  const reload = Effect.sync(() => spawnSync("systemctl", ["--user", "daemon-reload"]));

  yield* fs.writeFileString(
    join(folder, "command.sh"),
    `trap 'echo killed >> ${said}; exit 1' TERM
echo started >> ${said}
for n in 1 2 3 4; do sleep 0.5; done
echo finished >> ${said}
`,
  );
  yield* fs.writeFileString(
    join(folder, "main.sh"),
    `sh ${folder}/command.sh &
command=$!
trap 'wait $command; echo stopped >> ${said}; exit 0' TERM
while :; do sleep 0.1; done
`,
  );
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
    `[Service]\nExecStart=/bin/sh ${folder}/main.sh\nRestart=on-failure\n`,
  );
  yield* reload;
  yield* start(unit);
  yield* eventually(
    Effect.filterOrFail(fs.readFileString(said), (words) => words.includes("started")),
  );

  yield* drain(unit);

  expect(yield* fs.readFileString(said)).toBe("started\nfinished\nstopped\n");
  yield* drain(unit);
});

const updatesOnSystemd = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { isUpdating, start, startUpdater, stop } = yield* Services;
  const folder = realpathSync(yield* fs.makeTempDirectoryScoped());
  const said = join(folder, "said");
  const program = join(folder, "lumkin");
  const unit = `lumkin-test-${randomUUID()}.service`;
  const units = join(process.env["XDG_RUNTIME_DIR"] ?? "", "systemd/user");
  const reload = Effect.sync(() => spawnSync("systemctl", ["--user", "daemon-reload"]));

  yield* fs.writeFileString(
    program,
    `#!/bin/sh
systemctl --user stop ${unit}
echo "$1 outlived it" >> ${said}
`,
    { mode: 0o755 },
  );
  yield* fs.makeDirectory(units, { recursive: true });
  yield* Effect.addFinalizer(() =>
    Effect.ignore(
      Effect.all([stop(unit), fs.remove(join(units, unit), { force: true }), reload], {
        mode: "result",
      }),
    ),
  );
  yield* fs.writeFileString(join(units, unit), "[Service]\nExecStart=/bin/sleep 60\n");
  yield* reload;
  yield* start(unit);
  expect(yield* isUpdating(unit)).toBe(false);

  yield* startUpdater(unit, program);
  yield* eventually(Effect.filterOrFail(isUpdating(unit), (updating) => !updating));

  expect(yield* fs.readFileString(said)).toBe("update outlived it\n");
  expect(yield* Effect.flip(startUpdater(unit, join(folder, "nothing")))).toMatchObject({
    _tag: "ServiceFailed",
  });
});

const withoutSystemd = Effect.gen(function* () {
  const { find } = yield* Services;

  expect(yield* find(process.execPath)).toEqual([]);
});

it.live("finds, drains and updates the systemd service that runs a program", () =>
  (process.platform === "linux"
    ? Effect.all([onSystemd, drainsOnSystemd, updatesOnSystemd], { discard: true })
    : withoutSystemd
  ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
