import { userInfo } from "node:os";

import { Effect } from "effect";

import { run } from "#machines/service.ts";

export const systemd = (command: "systemctl" | "systemd-run", ...args: ReadonlyArray<string>) =>
  Effect.suspend(() => {
    process.env["XDG_RUNTIME_DIR"] ??= `/run/user/${userInfo().uid}`;

    return run(command, "--user", ...args);
  });

export const systemctl = (...args: ReadonlyArray<string>) => systemd("systemctl", ...args);
