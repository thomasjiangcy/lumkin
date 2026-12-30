import { spawn } from "node:child_process";
import { openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { Duration, Effect, FileSystem, Logger, Schedule, Schema } from "effect";

import { untilTerminalCloses } from "#cli/update.ts";
import { Releases } from "#releases/releases.ts";
import { Service, Services } from "#releases/services.ts";
import { TrustedRoots } from "#releases/signature.ts";
import { updateFrom } from "#releases/update-service.ts";

const [, , folder = "", address = "", from = "", signedBy = "", newer = "", older = ""] =
  process.argv;
const program = join(folder, "lumkin");
const roots = TrustedRoot.fromJSON(
  JSON.parse(readFileSync(new URL("trusted-root.json", import.meta.url), "utf8")),
);

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const stop = (unit: string) =>
  Effect.gen(function* () {
    const pid = Number(readFileSync(join(unit, "pid"), "utf8"));

    if (isRunning(pid)) {
      process.kill(pid);
    }
    yield* Effect.sync(() => isRunning(pid)).pipe(
      Effect.repeat({ while: (running) => running, schedule: Schedule.spaced("50 millis") }),
    );

    return "";
  });

const services = {
  ...Services.defaultValue(),
  get healthyWithin() {
    return Duration.seconds(Number(readFileSync(program, "utf8").includes(from) ? older : newer));
  },
  find: () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const file = join(folder, "service.json");

      return (yield* fs.exists(file))
        ? [
            yield* Schema.decodeEffect(Schema.fromJsonString(Service))(
              yield* fs.readFileString(file),
            ),
          ]
        : [];
    }).pipe(Effect.orDie),
  stop,
  drain: stop,
  rehearse: (_program: string, data: string) =>
    Services.defaultValue().rehearse(join(folder, "rehearse.sh"), data),
  start: (unit: string) =>
    Effect.sync(() => {
      const log = openSync(join(unit, "log"), "a");
      const service = spawn("sh", [join(unit, "run.sh")], {
        detached: true,
        stdio: ["ignore", log, log],
      });

      service.unref();
      writeFileSync(join(unit, "pid"), String(service.pid));

      return "";
    }),
};

updateFrom(program, from).pipe(
  untilTerminalCloses,
  Effect.tapCause((cause) => Effect.logError(cause)),
  Effect.provideService(Releases, { address, signedBy: () => signedBy }),
  Effect.provideService(TrustedRoots, () => Promise.resolve(roots)),
  Effect.provideService(Services, services),
  Effect.provide(NodeServices.layer),
  Effect.provideService(Logger.LogToStderr, true),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
