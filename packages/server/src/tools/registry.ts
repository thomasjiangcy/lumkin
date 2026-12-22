import { Context, Effect, Option } from "effect";
import type { SqlClient } from "effect/sql";

import type { Google } from "#connections/google.ts";
import type { Parallel } from "#connections/parallel.ts";
import type { Telegram } from "#connections/telegram.ts";
import { Environment } from "#environment/environment.ts";
import { FileSources } from "#files/sources.ts";
import type { FileStore } from "#files/store.ts";
import type { Models } from "#model/models.ts";
import type { ModelConnections } from "#model/providers.ts";
import type { Online } from "#machines/online.ts";
import { McpServers } from "#mcp/servers.ts";
import { Search } from "#search/search.ts";
import { inGroup, type Kind } from "#thread/kind.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import type { OutputStore } from "./outputs/outputs.ts";
import { addMachine } from "./add-machine.ts";
import {
  updateAutomation,
  updateEventReminder,
  updateReminder,
  createAutomation,
  createEventReminder,
  createReminder,
  deleteScheduled,
  listScheduled,
} from "./automations.ts";
import { calendarTools, listCalendars, shareCalendar } from "./calendar.ts";
import { updateSetting } from "./update-setting.ts";
import { codemode } from "./codemode.ts";
import { connect } from "./connect.ts";
import { currentTime } from "./current-time.ts";
import { disconnect } from "./disconnect.ts";
import { editFile } from "./edit-file.ts";
import { fetchFiles } from "./fetch-files.ts";
import { grepOutput } from "./grep-output.ts";
import { listMachines, removeMachine, renameMachine } from "./machines.ts";
import { query } from "./query.ts";
import { readFile } from "./read-file.ts";
import { readOutput } from "./read-output.ts";
import { replyInThread } from "./reply-in-thread.ts";
import { sendMessage } from "./send-message.ts";
import { shell } from "./shell.ts";
import { webFetch } from "./web-fetch.ts";
import { webSearch } from "./web-search.ts";
import { writeFile } from "./write-file.ts";
import type { Arguments, Tool } from "./tool.ts";

export type RegisteredTool = Tool<Arguments, OutputStore | SqlClient.SqlClient>;

const noEnvironment: ReadonlyArray<RegisteredTool> = [
  currentTime,
  readOutput,
  grepOutput,
  webFetch,
];

export const ToolRegistry = Context.Reference<ReadonlyArray<RegisteredTool>>(
  "lumkin/ToolRegistry",
  { defaultValue: () => noEnvironment },
);

const withService = <Parameters extends Arguments, R, Identifier, Shape>(
  tool: Tool<Parameters, R>,
  tag: Context.Key<Identifier, Shape>,
  service: Shape,
): Tool<Parameters, Exclude<R, Identifier>> => ({
  ...tool,
  run: (args, context) => Effect.provideService(tool.run(args, context), tag, service),
});

const withContext = <Parameters extends Arguments, R, Provided>(
  tool: Tool<Parameters, R>,
  context: Context.Context<Provided>,
): Tool<Parameters, Exclude<R, Provided>> => ({
  ...tool,
  run: (args, context_) => Effect.provide(tool.run(args, context_), context),
});

export const toolsFor = (
  kind: Kind,
  search: Context.Service.Shape<typeof Search>,
  mcp: Context.Service.Shape<typeof McpServers>,
  environment: Option.Option<Context.Service.Shape<typeof Environment>>,
  sources: Context.Service.Shape<typeof FileSources>,
  services: Context.Context<
    | SqlClient.SqlClient
    | Wakeup
    | Updates
    | FileStore
    | ModelConnections
    | Models
    | Google
    | Online
    | Parallel
    | Telegram
  >,
): ReadonlyArray<RegisteredTool> => {
  const searchWeb = withService(webSearch, Search, search);
  const fetchAgain = withContext(withService(fetchFiles, FileSources, sources), services);

  const scheduling =
    kind === "automation" || kind === "shared-automation"
      ? [withContext(sendMessage, services)]
      : [
          withContext(createReminder, services),
          withContext(createEventReminder, services),
          withContext(createAutomation, services),
          withContext(listScheduled, services),
          withContext(updateReminder, services),
          withContext(updateEventReminder, services),
          withContext(updateAutomation, services),
          withContext(deleteScheduled, services),
        ];

  const [createEvent, listEvents, updateEvent, deleteEvent] = calendarTools(
    inGroup(kind) ? "group" : "own",
  );
  const calendar = [
    withContext(createEvent, services),
    withContext(listEvents, services),
    withContext(updateEvent, services),
    withContext(deleteEvent, services),
  ];

  if (inGroup(kind)) {
    return [...noEnvironment, searchWeb, ...calendar, fetchAgain, ...scheduling];
  }

  return [
    ...noEnvironment,
    searchWeb,
    withService(codemode, McpServers, mcp),
    connect,
    addMachine,
    withContext(listMachines, services),
    withContext(renameMachine, services),
    withContext(removeMachine, services),
    withContext(disconnect, services),
    ...(kind === "main" ? [withContext(replyInThread, services)] : []),
    withContext(updateSetting, services),
    withContext(query, services),
    ...calendar,
    ...(kind === "automation"
      ? []
      : [withContext(listCalendars, services), withContext(shareCalendar, services)]),
    fetchAgain,
    ...scheduling,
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
};
