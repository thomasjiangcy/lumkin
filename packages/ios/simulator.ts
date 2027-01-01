import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { availableParallelism, homedir } from "node:os";

import { Data, Effect, Schema } from "effect";

export class CommandFailed extends Data.TaggedError("CommandFailed")<{
  readonly message: string;
}> {}

export const run = (
  program: string,
  args: ReadonlyArray<string>,
  env: Record<string, string> = {},
  cwd: string = import.meta.dirname,
  openFiles: ReadonlyArray<number> = [],
) =>
  Effect.callback<string, CommandFailed>((resume) => {
    const child = spawn(program, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "inherit", ...openFiles],
    });
    let output = "";

    child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("close", (code) =>
      resume(
        code === 0
          ? Effect.succeed(output)
          : Effect.fail(new CommandFailed({ message: `${output}\n${program} ${args[0]} failed` })),
      ),
    );

    return Effect.sync(() => child.kill());
  });

export const halfTheCores = ["-jobs", String(Math.ceil(availableParallelism() / 2))];

export const xcrun = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  run("xcrun", args, env);

const Simulators = Schema.fromJsonString(
  Schema.Struct({
    devices: Schema.Record(
      Schema.String,
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          udid: Schema.String,
          deviceTypeIdentifier: Schema.String,
        }),
      ),
    ),
  }),
);

const simulatorNamed = Effect.fnUntraced(function* (wanted: string, model = "iPhone") {
  const listed = yield* xcrun(["simctl", "list", "devices", "available", "--json"]);
  const { devices } = yield* Schema.decodeEffect(Simulators)(listed);
  const all = Object.entries(devices).flatMap(([runtime, on]) =>
    on.map((device) => ({ ...device, runtime })),
  );
  const own = all.find(({ name }) => name === wanted);
  const like = all
    .filter(({ name }) => name.startsWith(model))
    .toSorted((a, b) => b.runtime.localeCompare(a.runtime, "en", { numeric: true }))[0];

  if (own !== undefined) {
    return own.udid;
  }
  if (like === undefined) {
    return yield* new CommandFailed({
      message: `Xcode has no ${model} simulator. Add one in Xcode.`,
    });
  }

  return (yield* xcrun([
    "simctl",
    "create",
    wanted,
    like.deviceTypeIdentifier,
    like.runtime,
  ])).trim();
});

export const startedSimulator = (wanted: string, model?: string) =>
  Effect.acquireRelease(
    Effect.tap(simulatorNamed(wanted, model), (device) =>
      xcrun(["simctl", "bootstatus", device, "-b"]),
    ),
    (device) => Effect.ignore(xcrun(["simctl", "shutdown", device])),
  );

const turnToTest = Effect.acquireRelease(
  Effect.sync(() => openSync(`${homedir()}/Library/Caches/lumkin-tests.lock`, "a")),
  (lock) => Effect.sync(() => closeSync(lock)),
).pipe(Effect.flatMap((lock) => run("lockf", ["3"], {}, import.meta.dirname, [lock])));

export const testSimulator = Effect.andThen(turnToTest, startedSimulator("Lumkin tests"));

export const workbenchOn = Effect.fnUntraced(function* (device: string) {
  const build = `dist/build/${device}`;

  yield* xcrun([
    "xcodebuild",
    "build",
    "-quiet",
    "-project",
    "Lumkin.xcodeproj",
    "-scheme",
    "Workbench",
    "-destination",
    `platform=iOS Simulator,id=${device}`,
    "-derivedDataPath",
    build,
    ...halfTheCores,
  ]);
  yield* xcrun([
    "simctl",
    "install",
    device,
    `${build}/Build/Products/Debug-iphonesimulator/Workbench.app`,
  ]);
});

export const workbench = "io.github.thomasjiangcy.lumkin.workbench";
