import { spawn } from "node:child_process";

import { Data, Effect, Schema } from "effect";

export class CommandFailed extends Data.TaggedError("CommandFailed")<{
  readonly message: string;
}> {}

export const xcrun = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  Effect.callback<string, CommandFailed>((resume) => {
    const child = spawn("xcrun", args, {
      cwd: import.meta.dirname,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";

    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("close", (code) =>
      resume(
        code === 0
          ? Effect.succeed(output)
          : Effect.fail(new CommandFailed({ message: `${output}\nxcrun ${args[0]} failed` })),
      ),
    );

    return Effect.sync(() => child.kill());
  });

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

export const simulatorNamed = Effect.fnUntraced(function* (wanted: string) {
  const listed = yield* xcrun(["simctl", "list", "devices", "available", "--json"]);
  const { devices } = yield* Schema.decodeEffect(Simulators)(listed);
  const all = Object.entries(devices).flatMap(([runtime, on]) =>
    on.map((device) => ({ ...device, runtime })),
  );
  const own = all.find(({ name }) => name === wanted);
  const iPhone = all
    .filter(({ name }) => name.startsWith("iPhone"))
    .toSorted((a, b) => b.runtime.localeCompare(a.runtime, "en", { numeric: true }))[0];

  if (own !== undefined) {
    return own.udid;
  }
  if (iPhone === undefined) {
    return yield* new CommandFailed({
      message: "Xcode has no iPhone simulator. Add one in Xcode.",
    });
  }

  return (yield* xcrun([
    "simctl",
    "create",
    wanted,
    iPhone.deviceTypeIdentifier,
    iPhone.runtime,
  ])).trim();
});

export const workbenchOn = Effect.fnUntraced(function* (device: string) {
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
    "dist/build",
  ]);
  yield* xcrun(["simctl", "bootstatus", device, "-b"]);
  yield* xcrun([
    "simctl",
    "install",
    device,
    "dist/build/Build/Products/Debug-iphonesimulator/Workbench.app",
  ]);
});

export const workbench = "io.github.thomasjiangcy.lumkin.workbench";
