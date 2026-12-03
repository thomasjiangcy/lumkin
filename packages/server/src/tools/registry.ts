import { Context, Effect } from "effect";
import type { HttpClient } from "effect/http";

import { Environment } from "#environment/environment.ts";
import type { OutputStore } from "./outputs/outputs.ts";
import { currentTime } from "./current-time.ts";
import { editFile } from "./edit-file.ts";
import { grepOutput } from "./grep-output.ts";
import { readFile } from "./read-file.ts";
import { readOutput } from "./read-output.ts";
import { shell } from "./shell.ts";
import { publicWeb, webFetch } from "./web-fetch.ts";
import { writeFile } from "./write-file.ts";
import type { Arguments, Tool } from "./tool.ts";

/** A tool as the thread runs it, where long results are kept in the output store. */
export type RegisteredTool = Tool<Arguments, OutputStore>;

const onPublicWeb = <Parameters extends Arguments, R>(
  tool: Tool<Parameters, R>,
): Tool<Parameters, Exclude<R, HttpClient.HttpClient>> => ({
  ...tool,
  run: (args, context) => Effect.provide(tool.run(args, context), publicWeb),
});

const noEnvironment: ReadonlyArray<RegisteredTool> = [
  currentTime,
  readOutput,
  grepOutput,
  onPublicWeb(webFetch),
];

/** The tools offered to the model. Tests register their own. */
export const ToolRegistry = Context.Reference<ReadonlyArray<RegisteredTool>>(
  "lumkin/ToolRegistry",
  { defaultValue: () => noEnvironment },
);

/** `tool`, always acting in `environment`. */
export const inEnvironment = <Parameters extends Arguments, R>(
  tool: Tool<Parameters, R>,
  environment: Context.Service.Shape<typeof Environment>,
): Tool<Parameters, Exclude<R, Environment>> => ({
  ...tool,
  run: (args, context) => Effect.provideService(tool.run(args, context), Environment, environment),
});

/** Every tool, with those that act on files or run commands acting in `environment`. */
export const toolsIn = (
  environment: Context.Service.Shape<typeof Environment>,
): ReadonlyArray<RegisteredTool> => [
  ...noEnvironment,
  inEnvironment(readFile, environment),
  inEnvironment(writeFile, environment),
  inEnvironment(editFile, environment),
  inEnvironment(shell, environment),
];
