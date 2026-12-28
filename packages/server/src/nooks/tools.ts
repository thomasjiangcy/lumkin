import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import { Duration, Effect } from "effect";

import { runtime, unpacked } from "#unpacked.ts";
import type { ToolRun } from "./tool-program.ts";

const longest = Duration.seconds(20);
const mostOutput = 8_000_000;

export type Tool = "oxfmt" | "oxlint" | "tsrs";

const abi = process.platform === "linux" ? "-gnu" : "";
const compiler = `@tsrs/${process.platform}-${process.arch}${abi}`;

const requireHere = createRequire(import.meta.url);

const packageHere = (name: string, from = requireHere) =>
  dirname(from.resolve(`${name}/package.json`));

const main = sea.isSea() ? [] : [fileURLToPath(new URL("../cli/main.ts", import.meta.url))];

const compilerIn = async (directory: string) =>
  sea.isSea()
    ? join(await unpacked(directory, "nook-tools"), "node_modules", compiler)
    : packageHere(compiler, createRequire(join(packageHere("tsrs"), "package.json")));

const commandFor = Effect.fnUntraced(function* (tool: Tool, args: ReadonlyArray<string>) {
  const directory = yield* runtime;

  if (tool === "tsrs") {
    return { file: join(yield* Effect.promise(() => compilerIn(directory)), "tsrs"), args };
  }
  const run: ToolRun = { directory, tool, args };

  return { file: process.execPath, args: [...main, "nook-tool", JSON.stringify(run)] };
});

export const runTool = Effect.fn("nooks.runTool")(function* (
  tool: Tool,
  args: ReadonlyArray<string>,
  folder: string,
) {
  const command = yield* commandFor(tool, args);

  return yield* Effect.callback<string>((resume) => {
    const child = execFile(
      command.file,
      command.args,
      {
        cwd: folder,
        env: {},
        maxBuffer: mostOutput,
        timeout: Duration.toMillis(longest),
        killSignal: "SIGKILL",
      },
      (_, stdout, stderr) => resume(Effect.succeed(`${stdout}\n${stderr}`)),
    );

    return Effect.sync(() => child.kill("SIGKILL"));
  });
});
