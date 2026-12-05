import { Context, Effect, Option } from "effect";

import { Environment } from "#environment/environment.ts";
import { McpServers } from "#mcp/servers.ts";
import { Search } from "#search/search.ts";
import type { OutputStore } from "./outputs/outputs.ts";
import { codemode } from "./codemode.ts";
import { connect } from "./connect.ts";
import { currentTime } from "./current-time.ts";
import { editFile } from "./edit-file.ts";
import { grepOutput } from "./grep-output.ts";
import { readFile } from "./read-file.ts";
import { readOutput } from "./read-output.ts";
import { shell } from "./shell.ts";
import { webFetch } from "./web-fetch.ts";
import { webSearch } from "./web-search.ts";
import { writeFile } from "./write-file.ts";
import type { Arguments, Tool } from "./tool.ts";

/** A tool as the thread runs it, where long results are kept in the output store. */
export type RegisteredTool = Tool<Arguments, OutputStore>;

const noEnvironment: ReadonlyArray<RegisteredTool> = [
  currentTime,
  readOutput,
  grepOutput,
  webFetch,
];

/** The tools offered to the model. Tests register their own. */
export const ToolRegistry = Context.Reference<ReadonlyArray<RegisteredTool>>(
  "lumkin/ToolRegistry",
  { defaultValue: () => noEnvironment },
);

/** `tool`, always given `service` as `tag`. */
const withService = <Parameters extends Arguments, R, Identifier, Shape>(
  tool: Tool<Parameters, R>,
  tag: Context.Key<Identifier, Shape>,
  service: Shape,
): Tool<Parameters, Exclude<R, Identifier>> => ({
  ...tool,
  run: (args, context) => Effect.provideService(tool.run(args, context), tag, service),
});

/**
 * Every tool, with web searches made with `search`, and scripts that call the servers in `mcp`.
 * Those that act on files or run commands come only with an environment, and act in it.
 */
export const toolsFor = (
  search: Context.Service.Shape<typeof Search>,
  mcp: Context.Service.Shape<typeof McpServers>,
  environment: Option.Option<Context.Service.Shape<typeof Environment>>,
): ReadonlyArray<RegisteredTool> => [
  ...noEnvironment,
  withService(webSearch, Search, search),
  withService(codemode, McpServers, mcp),
  connect,
  ...Option.match(environment, {
    onNone: () => [],
    onSome: (environment) => [
      withService(readFile, Environment, environment),
      withService(writeFile, Environment, environment),
      withService(editFile, Environment, environment),
      withService(shell, Environment, environment),
    ],
  }),
];
