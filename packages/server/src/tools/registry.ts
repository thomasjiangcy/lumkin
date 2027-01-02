import { Context, Effect, type FileSystem } from "effect";
import type { SqlClient } from "effect/sql";

import type { Backups } from "#backups/backups.ts";
import type { CalendarServices } from "#calendar/services.ts";
import type { DocumentServices } from "#documents/services.ts";
import type { EmailServices } from "#email/services.ts";
import type { ApplePush } from "#connections/apple-push.ts";
import type { Embedding } from "#embedding/embedding.ts";
import type { CalendarSync } from "#calendar/sync.ts";
import type { Connector } from "#connections/connectors.ts";
import type { Credentials } from "#credentials/credentials.ts";
import type { Control } from "#control/control.ts";
import { Environment } from "#environment/environment.ts";
import type { Workspaces } from "#environment/workspaces.ts";
import { type FileSource, FileSources } from "#files/sources.ts";
import type { Channels } from "#external/channel.ts";
import type { FileStore } from "#files/store.ts";
import type { Online } from "#machines/online.ts";
import { McpServers } from "#mcp/servers.ts";
import type { Member } from "#member/member.ts";
import type { Models } from "#model/models.ts";
import type { ModelConnections } from "#model/providers.ts";
import type { Chrome } from "#browser/chrome.ts";
import { BrowserPages } from "#browser/pages.ts";
import type { NookChanges } from "#nooks/changes.ts";
import type { NookDatabases } from "#nooks/databases.ts";
import type { GroupChat } from "#external/group-members.ts";
import type { ScriptRun } from "#nooks/in-scripts.ts";
import type { NookProcesses } from "#nooks/processes.ts";
import type { Offerable } from "#offers/offerable.ts";
import { Search } from "#search/search.ts";
import { inGroup, isAutomation, type Kind } from "#thread/kind.ts";
import type { SnapshotPackages } from "#snapshots/packages.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import type { OutputStore } from "./outputs/outputs.ts";
import { addMachine } from "./add-machine.ts";
import { addSignIn } from "./add-sign-in.ts";
import { deleteNook, goBack, makeNook, share, update as updateNook } from "./nooks.ts";
import { ask, checkNook, lookAt, publish } from "./build-nooks.ts";
import { readFileSkill, readNookSkill } from "./read-skill.ts";
import { showModels } from "./show-models.ts";
import { showSignIns } from "./show-sign-ins.ts";
import {
  updateAutomation,
  updateEventReminder,
  updateReminder,
  updateScript,
  createAutomation,
  createEventReminder,
  createReminder,
  createScript,
  deleteScheduled,
  listScheduled,
} from "./automations.ts";
import {
  addGuests,
  answerInvitation,
  composeInvitation,
  groupCalendar,
  listCalendars,
  ownCalendar,
  setMainCalendar,
  shareCalendar,
} from "./calendar.ts";
import { transcribe } from "./transcribe.ts";
import { readAppearance, updateAppearance } from "./update-appearance.ts";
import { updateSetting } from "./update-setting.ts";
import { readThisGroup, updateThisGroup } from "./group-settings.ts";
import { actOnPage, handOverPage, openPage } from "./browser.ts";
import { checkServer } from "./check-server.ts";
import { closeCard } from "./close-card.ts";
import { composeEmail } from "./compose-email.ts";
import { codemode } from "./codemode.ts";
import { connect } from "./connect.ts";
import { currentTime } from "./current-time.ts";
import { disconnect } from "./disconnect.ts";
import { editFile } from "./edit-file.ts";
import { readDocumentTool, searchDocumentsTool } from "./documents.ts";
import { readEmailTool, searchEmailTool } from "./email.ts";
import { fetchFiles } from "./fetch-files.ts";
import { listCredentials, removeCredential, requestCredentials } from "./credentials.ts";
import { generateImage } from "./generate-image.ts";
import { grepOutput } from "./grep-output.ts";
import { invitePerson } from "./invite-person.ts";
import { cancelLook, holdMessage, lookAgain, sendNow } from "./looks.ts";
import { listMachines, removeMachine, renameMachine, shareMachine } from "./machines.ts";
import { saveNoteTool, searchNotesTool } from "./notes.ts";
import { readPolls, sendPoll } from "./polls.ts";
import { query } from "./query.ts";
import { react } from "./react.ts";
import { readFile } from "./read-file.ts";
import { readOutput } from "./read-output.ts";
import { readSettings } from "./read-settings.ts";
import { replyInThread } from "./reply-in-thread.ts";
import { requestPermission } from "./request-permission.ts";
import { sendCard } from "./send-card.ts";
import { sendFiles } from "./send-files.ts";
import { sendMessage } from "./send-message.ts";
import { showCardTool, stopSharing, tellOwner, updateCard } from "./sharing.ts";
import { shell } from "./shell.ts";
import { changeSnapshot, listSnapshots } from "./snapshots.ts";
import { watchVideo } from "./watch-video.ts";
import { webFetch } from "./web-fetch.ts";
import { webSearch } from "./web-search.ts";
import { writeFile } from "./write-file.ts";
import type { Arguments, Tool } from "./tool.ts";

export type RegisteredTool = Tool<Arguments, OutputStore | SqlClient.SqlClient>;

const inEveryThread: ReadonlyArray<RegisteredTool> = [
  currentTime,
  readOutput,
  grepOutput,
  webFetch,
];

export const ToolRegistry = Context.Reference<ReadonlyArray<RegisteredTool>>(
  "lumkin/ToolRegistry",
  { defaultValue: () => inEveryThread },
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
  readOnly: boolean,
  {
    operator,
    changesNooks,
    groupWithNooks,
  }: {
    readonly operator: boolean;
    readonly changesNooks: ScriptRun["changes"];
    readonly groupWithNooks: GroupChat | undefined;
  },
  search: Context.Service.Shape<typeof Search>,
  mcp: Context.Service.Shape<typeof McpServers>,
  environment: Context.Service.Shape<typeof Environment>,
  sources: ReadonlyMap<string, FileSource>,
  connectors: ReadonlyArray<Connector>,
  services: Context.Context<
    | SqlClient.SqlClient
    | Wakeup
    | Updates
    | CalendarServices
    | CalendarSync
    | EmailServices
    | DocumentServices
    | ApplePush
    | Channels
    | Backups
    | BrowserPages
    | SnapshotPackages
    | Workspaces
    | Embedding
    | FileStore
    | ModelConnections
    | Models
    | Online
    | Control
    | Credentials
    | Member
    | NookServices
  >,
): ReadonlyArray<RegisteredTool> => {
  const searchWeb = withService(webSearch(inGroup(kind)), Search, search);
  const fetchAgain = withContext(
    withService(withService(fetchFiles, FileSources, sources), Environment, environment),
    services,
  );

  const listen = withContext(transcribe, services);
  const browser = [
    withContext(openPage, services),
    withContext(actOnPage, services),
    withContext(handOverPage, services),
  ];

  const byThemselves = isAutomation(kind);
  const notes = [
    ...(byThemselves ? [] : [withContext(saveNoteTool, services)]),
    withContext(searchNotesTool, services),
  ];

  const sending = withContext(sendMessage, services);
  const allowed = (tools: ReadonlyArray<RegisteredTool>) =>
    readOnly ? tools.filter((tool) => tool.readOnly === true || tool === sending) : tools;
  const scheduling = byThemselves
    ? [sending]
    : [
        withContext(withService(sendFiles, Environment, environment), services),
        withContext(createReminder, services),
        withContext(createEventReminder, services),
        withContext(createAutomation, services),
        withContext(createScript, services),
        withContext(listScheduled, services),
        withContext(updateReminder, services),
        withContext(updateEventReminder, services),
        withContext(updateAutomation, services),
        withContext(updateScript, services),
        withContext(deleteScheduled, services),
      ];

  const files = [
    withContext(withService(generateImage(inGroup(kind)), Environment, environment), services),
    withContext(withService(readFile, Environment, environment), services),
    withContext(withService(watchVideo, Environment, environment), services),
    withService(writeFile, Environment, environment),
    withService(editFile, Environment, environment),
    withService(shell, Environment, environment),
    withContext(listCredentials, services),
    withContext(requestCredentials, services),
    ...(byThemselves ? [] : [readFileSkill]),
  ];

  const scripts = (run: ScriptRun) =>
    withContext(
      withService(withService(codemode(run), McpServers, mcp), Environment, environment),
      services,
    );

  if (inGroup(kind)) {
    const [createEvent, listEvents, updateEvent, deleteEvent] = groupCalendar;

    return allowed([
      ...inEveryThread,
      searchWeb,
      ...browser,
      ...(groupWithNooks === undefined
        ? []
        : [scripts({ readOnly, changes: changesNooks, group: groupWithNooks })]),
      withContext(createEvent, services),
      withContext(listEvents, services),
      withContext(updateEvent, services),
      withContext(deleteEvent, services),
      ...(byThemselves
        ? []
        : [
            withContext(react, services),
            sendPoll,
            withContext(readThisGroup, services),
            withContext(updateThisGroup, services),
          ]),
      withContext(readPolls, services),
      fetchAgain,
      listen,
      ...notes,
      ...scheduling,
      ...files,
    ]);
  }
  const [createEvent, listEvents, updateEvent, deleteEvent] = ownCalendar;

  return allowed([
    ...inEveryThread,
    searchWeb,
    ...browser,
    scripts({ readOnly, changes: changesNooks }),
    withContext(searchDocumentsTool, services),
    withContext(readDocumentTool, services),
    connect(connectors),
    addMachine,
    addSignIn,
    showSignIns,
    showModels,
    ...(operator ? [invitePerson, withContext(checkServer, services)] : []),
    withContext(listMachines, services),
    withContext(renameMachine, services),
    withContext(shareMachine, services),
    withContext(removeMachine, services),
    ...(byThemselves
      ? []
      : [withContext(listSnapshots, services), withContext(changeSnapshot, services)]),
    withContext(removeCredential, services),
    disconnect(connectors),
    requestPermission(connectors),
    withContext(closeCard, services),
    ...(kind === "main" ? [withContext(replyInThread, services)] : []),
    ...(kind === "private"
      ? [withContext(react, services), sendPoll, withContext(readPolls, services)]
      : []),
    ...(kind === "main" || kind === "private"
      ? [
          withContext(composeEmail, services),
          withContext(composeInvitation, services),
          withContext(addGuests, services),
          withContext(sendCard, services),
          withContext(updateCard, services),
          withContext(readAppearance, services),
          withContext(updateAppearance, services),
        ]
      : []),
    withContext(readSettings, services),
    withContext(updateSetting, services),
    withContext(query, services),
    withContext(createEvent, services),
    withContext(listEvents, services),
    withContext(updateEvent, services),
    withContext(deleteEvent, services),
    withContext(answerInvitation, services),
    ...(kind === "automation"
      ? []
      : [
          withContext(listCalendars, services),
          withContext(shareCalendar, services),
          withContext(stopSharing, services),
          withContext(setMainCalendar, services),
        ]),
    fetchAgain,
    listen,
    ...notes,
    ...(byThemselves
      ? []
      : [
          withContext(withService(makeNook, McpServers, mcp), services),
          withContext(updateNook, services),
          withContext(withService(goBack, McpServers, mcp), services),
          withContext(share, services),
          withContext(deleteNook, services),
        ]),
    ...scheduling,
    ...files,
  ]);
};

export type NookServices =
  | CalendarServices
  | CalendarSync
  | Control
  | FileStore
  | FileSystem.FileSystem
  | Member
  | Chrome
  | NookChanges
  | NookDatabases
  | NookProcesses
  | SqlClient.SqlClient
  | Updates;

export const toolsForNook = (
  environment: Context.Service.Shape<typeof Environment>,
  { searchesChats }: { readonly searchesChats: boolean },
  services: Context.Context<NookServices>,
): ReadonlyArray<RegisteredTool> => [
  readOutput,
  grepOutput,
  withContext(withService(readFile, Environment, environment), services),
  withService(writeFile, Environment, environment),
  withService(editFile, Environment, environment),
  readNookSkill,
  ...(searchesChats ? [withContext(query, services)] : []),
  withContext(checkNook, services),
  withContext(lookAt, services),
  withContext(publish, services),
  withContext(ask, services),
];

export const toolsForLook = (
  tools: ReadonlyArray<RegisteredTool>,
  { group }: { readonly group: boolean },
  offerable: ReadonlyArray<Offerable>,
  services: Context.Context<
    ApplePush | Channels | Control | Member | SqlClient.SqlClient | Updates | Wakeup
  >,
): ReadonlyArray<RegisteredTool> => [
  ...tools.filter(
    (tool) =>
      tool !== webFetch &&
      tool.name !== "browser__open" &&
      (group || tool.name !== sendMessage.name),
  ),
  ...(group ? [] : [withContext(sendNow, services), withContext(holdMessage(offerable), services)]),
  withContext(listScheduled, services),
  withContext(lookAgain, services),
  withContext(cancelLook, services),
];

export const toolsForPrivateLook = (
  services: Context.Context<
    | ApplePush
    | CalendarServices
    | CalendarSync
    | Channels
    | Control
    | EmailServices
    | Embedding
    | Member
    | SqlClient.SqlClient
    | Updates
    | Wakeup
  >,
): ReadonlyArray<RegisteredTool> => {
  const [, listEvents] = ownCalendar;

  return [
    currentTime,
    readOutput,
    grepOutput,
    withContext(searchNotesTool, services),
    withContext(listEvents, services),
    withContext(searchEmailTool, services),
    withContext(readEmailTool, services),
    withContext(showCardTool, services),
    withContext(tellOwner, services),
  ];
};
