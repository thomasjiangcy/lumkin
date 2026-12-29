import { startWorkspace } from "#environment/running.ts";
import type { Command } from "#programs.ts";

export const workspaceFolder = "/workspace";

const root = [
  "-u",
  "root",
  "-e",
  "HOME=/root",
  "-e",
  "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
];

export const workspaceInside = (shell: (as: ReadonlyArray<string>, script: string) => Command) =>
  startWorkspace(
    shell(root, `exec /lumkin/lumkin workspace ${workspaceFolder}`),
    workspaceFolder,
    process.env,
  );
