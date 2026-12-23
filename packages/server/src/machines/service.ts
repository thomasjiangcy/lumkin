import { createHash } from "node:crypto";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import * as sea from "node:sea";

import { Data, Duration, Effect, FileSystem, Schedule, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { readIdentity } from "./identity.ts";

export class ServiceFailed extends Data.TaggedError("ServiceFailed")<{
  readonly message: string;
}> {}

const home = homedir();
const name =
  home === userInfo().homedir
    ? "lumkin-node"
    : `lumkin-node-${createHash("sha256").update(home).digest("hex").slice(0, 8)}`;
const program = [process.execPath, ...(sea.isSea() ? [] : process.argv.slice(1, 2)), "node"];
const restartAfter = 60;
const lingering = "/var/lib/systemd/linger";

export const run = Effect.fnUntraced(
  function* (command: string, ...args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(ChildProcess.make(command, args));
    const said = (yield* Stream.mkString(Stream.decodeText(handle.all))).trim();

    if ((yield* handle.exitCode) !== 0) {
      return yield* new ServiceFailed({ message: `${command} ${args[0]} said: ${said}` });
    }

    return said;
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", ({ message }) => new ServiceFailed({ message })),
);

const write = Effect.fnUntraced(function* (file: string, contents: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.makeDirectory(dirname(file), { recursive: true });
  yield* fs.writeFileString(file, contents);
});

const erase = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(file, { force: true }));

const xml = (text: string) =>
  `<string>${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;

const launchd = Effect.sync(() => {
  const domain = `gui/${userInfo().uid}`;
  const file = join(home, "Library/LaunchAgents", `${name}.plist`);
  const log = join(home, "Library/Logs", `${name}.log`);
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${xml(name)}
  <key>ProgramArguments</key><array>${program.map(xml).join("")}</array>
  <key>EnvironmentVariables</key><dict><key>HOME</key>${xml(home)}</dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>${restartAfter}</integer>
  <key>StandardErrorPath</key>${xml(log)}
</dict>
</plist>
`;
  const stop = Effect.ignore(run("launchctl", "bootout", `${domain}/${name}`));

  return {
    start: Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      yield* stop;
      yield* fs.makeDirectory(dirname(log), { recursive: true });
      yield* write(file, plist);
      yield* run("launchctl", "bootstrap", domain, file).pipe(
        Effect.retry({ times: 5, schedule: Schedule.spaced(Duration.millis(500)) }),
      );
    }),
    afterStart: Effect.void,
    stop,
    forget: erase(file),
  };
});

const quoted = (text: string) =>
  `"${text.replace(/["\\]/g, "\\$&").replaceAll("%", "%%").replaceAll("$", "$$$$")}"`;

const keepAfterLogout = Effect.gen(function* () {
  const { username } = userInfo();
  const fs = yield* FileSystem.FileSystem;

  if (yield* Effect.orElseSucceed(fs.exists(join(lingering, username)), () => false)) {
    return;
  }

  yield* run("loginctl", "enable-linger", "--no-ask-password").pipe(
    Effect.catch(() =>
      Effect.logWarning(
        `It connects only while you're logged in to this machine. To keep it connected after that, run: sudo loginctl enable-linger ${username}`,
      ),
    ),
  );
});

const systemd = Effect.sync(() => {
  const unit = `${name}.service`;
  const file = join(home, ".config/systemd/user", unit);
  const disable = Effect.ignore(run("systemctl", "--user", "disable", unit));

  return {
    start: Effect.gen(function* () {
      yield* write(
        file,
        `[Unit]
Description=Keeps this machine connected to Lumkin

[Service]
ExecStart=${program.map(quoted).join(" ")}
Environment=${quoted(`HOME=${home}`)}
Restart=on-failure
RestartSec=${restartAfter}

[Install]
WantedBy=default.target
`,
      );
      yield* run("systemctl", "--user", "daemon-reload");
      yield* run("systemctl", "--user", "enable", file);
      yield* run("systemctl", "--user", "restart", unit);
    }),
    afterStart: keepAfterLogout,
    stop: Effect.ignore(run("systemctl", "--user", "stop", unit)),
    forget: Effect.andThen(disable, erase(file)),
  };
});

const service = Effect.gen(function* () {
  switch (process.platform) {
    case "darwin":
      return yield* launchd;
    case "linux":
      return yield* systemd;
    default:
      return yield* new ServiceFailed({
        message: `Lumkin can't run in the background on ${process.platform} yet.`,
      });
  }
});

export const install = Effect.gen(function* () {
  const { address } = yield* readIdentity;

  const { start, afterStart } = yield* service;

  yield* start;
  yield* Effect.logInfo(
    `This machine now connects to ${address} in the background. To stop that, run lumkin node uninstall.`,
  );
  yield* afterStart;
});

export const forgetService = Effect.ignore(Effect.flatMap(service, ({ forget }) => forget));

export const uninstall = Effect.gen(function* () {
  const { stop, forget } = yield* service;

  yield* stop;
  yield* forget;
  yield* Effect.logInfo("This machine no longer connects in the background.");
});
