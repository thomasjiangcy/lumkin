import { type ChildProcessByStdio, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { readdirSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { ConfigProvider, Duration, Effect, FileSystem, Layer, Schedule } from "effect";
import type { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import { Database } from "#database/database.ts";
import { sandboxFolderIn } from "#machines/identity.ts";
import { Member } from "#member/member.ts";

const executable = process.env["LUMKIN_EXECUTABLE"];

export const target = executable === undefined ? "source" : "executable";

const serverPackage = fileURLToPath(new URL("../..", import.meta.url));

const session = {
  PATH: process.env["PATH"],
  XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"],
  DBUS_SESSION_BUS_ADDRESS: process.env["DBUS_SESSION_BUS_ADDRESS"],
};

export const command = (args: ReadonlyArray<string>): [string, ...Array<string>] =>
  executable === undefined
    ? [process.execPath, `${serverPackage}src/cli/main.ts`, ...args]
    : [resolve(executable), ...args];

const start = (
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  input?: string,
  [file, ...rest] = command(args),
) => {
  const child = spawn(file, rest, {
    cwd: serverPackage,
    env: { ...session, HOME: process.env["HOME"], ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  child.stdin.end(input);

  return child;
};

export interface Exited {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export const run = (
  args: ReadonlyArray<string>,
  env: Record<string, string> = {},
  input?: string,
) =>
  Effect.callback<Exited>((resume) => {
    const child = start(args, env, input);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("close", (code) => resume(Effect.succeed({ code, stdout, stderr })));

    return Effect.sync(() => child.kill("SIGKILL"));
  });

const watching = Effect.fnUntraced(function* (
  child: ChildProcessByStdio<Writable | null, Readable, Readable>,
) {
  let stderr = "";
  let from = 0;
  const closed = new Promise<number | null>((done) => child.on("close", done));

  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  yield* Effect.addFinalizer(() => Effect.sync(() => child.kill("SIGKILL")));

  return {
    says: (words: string) =>
      Effect.suspend(() => {
        const at = stderr.indexOf(words, from);
        if (at === -1) {
          return Effect.fail(`Never said "${words}":\n${stderr}`);
        }
        from = at + words.length;
        return Effect.void;
      }).pipe(Effect.retry({ times: 200, schedule: Schedule.spaced("50 millis") }), Effect.orDie),
    stop: Effect.promise(() => {
      child.kill("SIGTERM");
      return closed;
    }),
    ended: Effect.promise(() => closed),
  };
});

export const runUntil = (args: ReadonlyArray<string>, env: Record<string, string>) =>
  Effect.suspend(() => watching(start(args, env)));

export const runShell = (command: string, env: Record<string, string>) =>
  Effect.suspend(() =>
    watching(
      spawn("sh", ["-c", command], {
        env: { ...session, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      }),
    ),
  );

const portsNoSystemHandsOut = { from: 20_000, to: 32_000 };
const portsPerWorker = 300;
const workers = (portsNoSystemHandsOut.to - portsNoSystemHandsOut.from) / portsPerWorker;
const worker = Number(process.env["VITEST_POOL_ID"] ?? 0) % workers;
const workersFirstPort = portsNoSystemHandsOut.from + worker * portsPerWorker;
let portsTried = randomInt(portsPerWorker);

export const freePort = Effect.callback<number, Error>((resume) => {
  const port = workersFirstPort + (portsTried++ % portsPerWorker);
  const probe = createServer()
    .once("error", (error) => resume(Effect.fail(error)))
    .listen(port, "127.0.0.1", () => probe.close(() => resume(Effect.succeed(port))));
}).pipe(Effect.retry({ times: 20 }), Effect.orDie);

const longestStop = Duration.seconds(20);
export const longestToPrepare = Duration.minutes(5);

export const serve = Effect.fnUntraced(function* (
  env: Record<string, string>,
  program?: [string, ...Array<string>],
) {
  const port = yield* freePort;
  const url = `http://localhost:${port}`;
  const child = start(
    ["serve"],
    { LUMKIN_PORT: String(port), LUMKIN_URL: url, ...env },
    undefined,
    program,
  );
  const output = { stdout: "", stderr: "" };
  const closed = new Promise<number | null>((done) => child.on("close", done));

  child.stdout.on("data", (chunk: Buffer) => (output.stdout += chunk.toString()));
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      child.kill("SIGTERM");

      return Effect.promise(() => closed).pipe(
        Effect.timeoutOrElse({
          duration: longestStop,
          orElse: () => Effect.sync(() => child.kill("SIGKILL")),
        }),
      );
    }),
  );
  yield* Effect.promise(
    () =>
      new Promise<void>((listening, failed) => {
        child.stderr.on("data", (chunk: Buffer) => {
          output.stderr += chunk.toString();

          if (output.stderr.includes("Listening on")) {
            listening();
          }
        });
        void closed.then(() => failed(new Error(`Stopped before listening:\n${output.stderr}`)));
      }),
  );

  return {
    url,
    canRunCommands:
      process.platform === "linux"
        ? Effect.suspend(() =>
            output.stderr.includes("Built the system commands run in")
              ? Effect.void
              : Effect.fail("Not yet"),
          ).pipe(
            Effect.retry({
              schedule: Schedule.spaced("200 millis"),
              while: () => !output.stderr.includes("Couldn't build the system commands run in"),
            }),
            Effect.timeout(longestToPrepare),
            Effect.catch(() => Effect.die(new Error(`It can't run commands:\n${output.stderr}`))),
          )
        : Effect.void,
    stop: Effect.promise(async (): Promise<Exited> => {
      child.kill("SIGTERM");

      return { code: await closed, ...output };
    }),
  };
});

export const ownersFolder = (directory: string) => {
  const people = join(directory, "people");

  return join(people, readdirSync(people)[0] ?? "");
};

const controlIn = (directory: string) =>
  Layer.fresh(Control.layer).pipe(
    Layer.provide(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }), {
        asPrimary: true,
      }),
    ),
  );

export const inControl = <A, E>(directory: string, effect: Effect.Effect<A, E, Control>) =>
  Effect.provide(effect, controlIn(directory));

export const inDatabase = <A, E>(
  directory: string,
  effect: Effect.Effect<A, E, SqlClient.SqlClient>,
) =>
  Effect.suspend(() => {
    const folder = ownersFolder(directory);
    const owner = Layer.succeed(Member, { id: basename(folder), folder });

    return Effect.provide(
      effect,
      Database.pipe(Layer.provide(Layer.merge(owner, controlIn(directory)))),
    );
  });

export const homeWithoutSandboxes = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped();
  const inTheWay = sandboxFolderIn(home);

  yield* fs.makeDirectory(dirname(inTheWay), { recursive: true });
  yield* fs.writeFileString(inTheWay, "");

  return home;
});
