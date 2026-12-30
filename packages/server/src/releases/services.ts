import { userInfo } from "node:os";
import { basename, join, resolve } from "node:path";

import {
  ConfigProvider,
  Context,
  Duration,
  Effect,
  FileSystem,
  Option,
  Schedule,
  Schema,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { dataDirectory } from "#data-directory.ts";
import { host, port } from "#listening.ts";
import { run } from "#machines/service.ts";
import { rehearsed } from "./rehearsed.ts";

export const Service = Schema.Struct({
  unit: Schema.String,
  data: Schema.String,
  health: Schema.String,
});

const systemd = (command: "systemctl" | "systemd-run", ...args: ReadonlyArray<string>) =>
  Effect.suspend(() => {
    process.env["XDG_RUNTIME_DIR"] ??= `/run/user/${userInfo().uid}`;

    return run(command, "--user", ...args);
  });

const systemctl = (...args: ReadonlyArray<string>) => systemd("systemctl", ...args);

const listed = (text: string) => text.split("\0").filter((part) => part !== "");

const servedBy = Effect.fnUntraced(function* (program: string, unit: string, pid: string) {
  const fs = yield* FileSystem.FileSystem;
  const about = join("/proc", pid);
  const running = yield* fs.readLink(join(about, "exe"));
  const args = listed(yield* fs.readFileString(join(about, "cmdline")));

  if (running.replace(/ \(deleted\)$/, "") !== program || !args.includes("serve")) {
    return Option.none();
  }

  const settings = ConfigProvider.fromEnv({
    env: Object.fromEntries(
      listed(yield* fs.readFileString(join(about, "environ"))).map((setting) => {
        const [name = "", ...value] = setting.split("=");

        return [name, value.join("=")];
      }),
    ),
  });
  const at = yield* host.parse(settings);

  return Option.some({
    unit,
    data: resolve(yield* fs.readLink(join(about, "cwd")), yield* dataDirectory.parse(settings)),
    health: `http://${at.includes(":") ? `[${at}]` : at}:${yield* port.parse(settings)}/health`,
  });
});

const find = Effect.fn("services.find")(function* (program: string) {
  const shown = yield* systemctl("show", "*.service", "--property=Id,MainPID").pipe(
    Effect.orElseSucceed(() => ""),
  );
  const found = yield* Effect.forEach(shown.split("\n\n"), (service) => {
    const [, unit = ""] = /^Id=(.+)$/m.exec(service) ?? [];
    const [, pid = "0"] = /^MainPID=(\d+)$/m.exec(service) ?? [];

    return pid === "0"
      ? Effect.succeedNone
      : Effect.orElseSucceed(servedBy(program, unit, pid), Option.none);
  });

  return found.flatMap(Option.toArray);
});

const drainsWithin = Duration.minutes(6);

const mainPid = (unit: string) => systemctl("show", unit, "--property=MainPID", "--value");

const stop = (unit: string) => systemctl("stop", unit);

const drain = Effect.fn("services.drain")(function* (unit: string) {
  const running = yield* mainPid(unit);

  if (running !== "0") {
    yield* Effect.ignore(systemctl("kill", "--kill-who=main", "--signal=SIGTERM", unit));
    yield* mainPid(unit).pipe(
      Effect.repeat({
        while: (now) => now === running,
        schedule: Schedule.spaced(Duration.millis(250)),
      }),
      Effect.timeoutOption(drainsWithin),
    );
  }

  return yield* stop(unit);
});

const updaterOf = (unit: string) => `${basename(unit, ".service")}-update.service`;

const startUpdater = (unit: string, program: string) =>
  systemd(
    "systemd-run",
    "--collect",
    "--quiet",
    "--service-type=exec",
    `--unit=${updaterOf(unit)}`,
    "--description=Updates Lumkin",
    program,
    "update",
  );

const isUpdating = (unit: string) =>
  systemctl("show", updaterOf(unit), "--property=ActiveState", "--value").pipe(
    Effect.map((state) => state !== "inactive" && state !== "failed"),
  );

const rehearse = Effect.fn("services.rehearse")(function* (program: string, data: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const said = yield* spawner.string(
    ChildProcess.make(program, ["rehearse", data], { stdin: "ignore", stderr: "inherit" }),
  );

  return said.trim() === rehearsed;
});

export const Services = Context.Reference("lumkin/Services", {
  defaultValue: () => ({
    healthyWithin: Duration.minutes(2),
    find,
    drain,
    stop,
    startUpdater,
    isUpdating,
    rehearse,
    start: (unit: string) =>
      Effect.andThen(Effect.ignore(systemctl("reset-failed", unit)), systemctl("start", unit)),
  }),
});
