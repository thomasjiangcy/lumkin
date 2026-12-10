import { Context, Effect, Option } from "effect";
import type { SqlClient } from "effect/sql";

import { Environment } from "#environment/environment.ts";
import type { FileStore } from "#files/store.ts";
import type { Models } from "#model/models.ts";
import type { ModelConnections } from "#model/providers.ts";
import { McpServers } from "#mcp/servers.ts";
import { Search } from "#search/search.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import type { OutputStore } from "./outputs/outputs.ts";
import { changeSetting } from "./change-setting.ts";
import { codemode } from "./codemode.ts";
import { connect } from "./connect.ts";
import { currentTime } from "./current-time.ts";
import { editFile } from "./edit-file.ts";
import { grepOutput } from "./grep-output.ts";
import { readFile } from "./read-file.ts";
import { readOutput } from "./read-output.ts";
import { replyInThread } from "./reply-in-thread.ts";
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

/** `tool`, always given what it needs from `context`. */
const withContext = <Parameters extends Arguments, R, Provided>(
  tool: Tool<Parameters, R>,
  context: Context.Context<Provided>,
): Tool<Parameters, Exclude<R, Provided>> => ({
  ...tool,
  run: (args, context_) => Effect.provide(tool.run(args, context_), context),
});

/**
 * Every tool, with web searches made with `search`, and scripts that call the servers in `mcp`.
 * Those that act on files or run commands come only with an environment, and act in it. Handing a
 * message to a thread and changing a setting come with the database and updates, changing a
 * setting with the model connections too, and reading a file with the file store, to keep pictures
 * and PDFs it shows the model.
 */
export const toolsFor = (
  search: Context.Service.Shape<typeof Search>,
  mcp: Context.Service.Shape<typeof McpServers>,
  environment: Option.Option<Context.Service.Shape<typeof Environment>>,
  services: Context.Context<
    SqlClient.SqlClient | Wakeup | Updates | FileStore | ModelConnections | Models
  >,
): ReadonlyArray<RegisteredTool> => [
  ...noEnvironment,
  withService(webSearch, Search, search),
  withService(codemode, McpServers, mcp),
  connect,
  withContext(replyInThread, services),
  withContext(changeSetting, services),
  ...Option.match(environment, {
    onNone: () => [],
    onSome: (environment) => [
      withContext(withService(readFile, Environment, environment), services),
      withService(writeFile, Environment, environment),
      withService(editFile, Environment, environment),
      withService(shell, Environment, environment),
    ],
  }),
];
