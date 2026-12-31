import type { RunningBrowser } from "#browser/rpcs.ts";
import { startBrowser } from "#browser/running.ts";
import { largestScreen } from "#browser/screen.ts";
import type { Command } from "#programs.ts";

const display = ":1";
const start = [
  `Xvfb ${display} -screen 0 ${largestScreen}x${largestScreen}x24 -shmem -noreset -nolisten tcp > /dev/null 2>&1 &`,
  `until xset -display ${display} q > /dev/null 2>&1; do sleep 0.05; done`,
  `DISPLAY=${display} openbox > /dev/null 2>&1 &`,
  "exec /lumkin/lumkin browser",
].join("\n");
const user = ["-u", "browser", "-e", "HOME=/home/browser"];
const own = {
  type: "own",
  launch: {
    runtime: "/home/browser/lumkin",
    executable: "/usr/bin/chromium",
    folder: "/tmp",
    alsoReach: [],
    display,
    mostMemory: 3 * 1024 ** 3,
    voxl: "/lumkin/voxl",
  },
} satisfies RunningBrowser;

export const browserInside = (shell: (as: ReadonlyArray<string>, script: string) => Command) =>
  startBrowser(shell(user, start), own, process.env);
