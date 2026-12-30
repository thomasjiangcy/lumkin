import { join } from "node:path";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import type { Command } from "#programs.ts";
import type { Shared } from "./sealed.ts";

const program = "program";
const repository = fileURLToPath(new URL("../../../..", import.meta.url));
const parts = [
  "node_modules",
  "packages/server/node_modules",
  "packages/server/package.json",
  "packages/server/src",
];

const reads = (folder: string, as: string): Shared => ({
  folder,
  as: join(program, as),
  writes: false,
});

export const programInside: ReadonlyArray<Shared> = sea.isSea()
  ? [reads(process.execPath, "lumkin")]
  : [
      reads(process.execPath, "lumkin"),
      ...parts.map((part) => reads(join(repository, part), part)),
    ];

export const lumkinInside = (within: string, command: string, ...args: ReadonlyArray<string>) =>
  [
    join(within, program, "lumkin"),
    ...(sea.isSea() ? [] : [join(within, program, "packages/server/src/cli/main.ts")]),
    command,
    ...args,
  ] satisfies Command;
