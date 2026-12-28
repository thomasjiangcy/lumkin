import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as sea from "node:sea";
import { pathToFileURL } from "node:url";

import { unpacked } from "#unpacked.ts";

export type ToolRun = {
  readonly directory: string;
  readonly tool: "oxfmt" | "oxlint";
  readonly args: ReadonlyArray<string>;
};

const packed = async (directory: string, tool: string) => {
  const folder = await unpacked(directory, "nook-tools");
  const load: (url: string) => Promise<unknown> = createRequire(join(folder, "bridge.cjs"))(
    "./bridge.cjs",
  );

  return { load, cli: join(folder, "node_modules", tool, "dist/cli.js") };
};

const here = (tool: string) => ({
  load: (url: string): Promise<unknown> => import(url),
  cli: join(dirname(createRequire(import.meta.url).resolve(`${tool}/package.json`)), "dist/cli.js"),
});

export const runToolHere = async (json: string) => {
  const { directory, tool, args }: ToolRun = JSON.parse(json);
  const { load, cli } = sea.isSea() ? await packed(directory, tool) : here(tool);

  process.argv = [process.execPath, cli, ...args];
  await load(pathToFileURL(cli).href);
};
