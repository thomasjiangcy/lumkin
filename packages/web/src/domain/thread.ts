import { DateTime, Predicate, Schema } from "effect";

import { type ThreadOn as ThreadOnSchema, type Waiting as WaitingMessage } from "@lumkin/api";
import type { Content, File, StoredFile } from "@lumkin/api/content.ts";
import { type ThreadEvent as ThreadEventSchema, type UpcomingEvent } from "@lumkin/api/events.ts";
import { type Connected, ModelProvider, Permission } from "@lumkin/api/providers.ts";
import { isStepPart } from "@lumkin/api/steps.ts";
import type { Why } from "@lumkin/words/failures.ts";
import { connectionNames, credentialNames } from "./providers.ts";

type Waiting = typeof WaitingMessage.Type;
type ThreadEvent = typeof ThreadEventSchema.Type;
export type ThreadOn = typeof ThreadOnSchema.Type;
export type Attachment = typeof File.Type;

export interface ToolWords {
  readonly doing: string;
  readonly did: string;
  readonly code?: string;
  readonly tally?: Tally;
}

export interface Tally {
  readonly one: string;
  readonly many: (count: number) => string;
}

const times = (count: number) => (count === 2 ? "twice" : `${count} times`);
const counted = (one: string, many: (count: number) => string): Tally => ({ one, many });

export type Item =
  | { readonly kind: "day"; readonly key: string; readonly day: number }
  | {
      readonly kind: "you";
      readonly key: string;
      readonly text: string;
      readonly files: ReadonlyArray<Attachment>;
      readonly time: number | null;
      readonly waiting?: true;
    }
  | { readonly kind: "said"; readonly key: string; readonly text: string }
  | {
      readonly kind: "files";
      readonly key: string;
      readonly files: ReadonlyArray<typeof StoredFile.Type>;
    }
  | {
      readonly kind: "sent";
      readonly key: string;
      readonly name: string | null;
      readonly text: string;
      readonly time: number;
      readonly event: typeof UpcomingEvent.Type | null;
    }
  | {
      readonly kind: "thought";
      readonly key: string;
      readonly heading: string | null;
      readonly text: string;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly words: ToolWords;
      readonly state: "asked" | "running" | "waiting" | "done" | "stopped" | "skipped";
      readonly outputIn: string | null;
      readonly failed: boolean;
    }
  | { readonly kind: "connected"; readonly key: string; readonly words: string }
  | { readonly kind: "pending"; readonly key: string }
  | { readonly kind: "failed"; readonly key: string; readonly why: Why | null }
  | {
      readonly kind: "run-failed";
      readonly key: string;
      readonly name: string;
      readonly why: Why | null;
    }
  | { readonly kind: "stopped"; readonly key: string }
  | {
      readonly kind: "steps";
      readonly key: string;
      readonly steps: ReadonlyArray<Step>;
      readonly running: boolean;
      readonly pending: string | null;
    };

export type Step = Extract<Item, { kind: "thought" | "tool" | "said" }>;

export interface Thread {
  readonly items: ReadonlyArray<Item>;
  readonly working: boolean;
}

export const textOf = (content: Content) =>
  content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

const filesOf = (content: Content) => content.filter((part) => part.type === "file");

const permissionNames: Readonly<Record<typeof Permission.Type, string>> = {
  read_email: "read email",
  write_drafts: "write drafts",
  organize_email: "tidy email",
  read_calendars: "see calendars",
  change_events: "change events",
};

const permissionWords = (permission: string): ToolWords => {
  const what = Schema.is(Permission)(permission)
    ? `permission to ${permissionNames[permission]}`
    : "permission";

  return { doing: `Getting ${what}`, did: `Got ${what}` };
};

export const connectedWords = (connected: typeof Connected.Type) => {
  switch (connected.kind) {
    case "model":
      return `Connected ${connectionNames[connected.provider]}`;
    case "google":
      return `Connected ${connected.account}${connected.without === undefined ? "" : `, without ${connected.without.join(" or ")}`}`;
    case "permission":
      return `Lumkin can ${permissionNames[connected.permission]} in ${connected.account}`;
    case "telegram":
      return `Connected @${connected.account}`;
    case "search":
      return "Connected Parallel";
    case "transcription":
      return "Turned on transcription";
    case "machine":
      return `Added ${connected.name}`;
    case "ios":
      return "Connected the Lumkin app";
    case "large-files":
      return "Turned on big files";
    case "files":
      return connected.did === "moved"
        ? "Moved your files"
        : connected.did === "deleted-old"
          ? "Deleted the old copies"
          : "Changed the bucket's key";
    case "invite":
      return `${connected.name} joined`;
  }
};

const asString = (value: unknown) => (typeof value === "string" ? value : "");

const scriptWords = (code: string): ToolWords => {
  if (/\bemail\.\w+_draft\s*\(/.test(code)) {
    return { doing: "Drafting an email", did: "Drafted an email" };
  }
  if (/\bemail\.update\s*\(/.test(code)) {
    return { doing: "Updating email", did: "Updated email" };
  }
  if (/\bemail\.fetch_attachments\s*\(/.test(code)) {
    return { doing: "Getting attachments", did: "Got attachments" };
  }
  if (/\bemail\.\w+\s*\(/.test(code)) {
    return { doing: "Checking email", did: "Checked email" };
  }
  return {
    doing: "Running a script",
    did: "Ran a script",
    tally: counted("ran a script", (n) => `ran ${n} scripts`),
  };
};

const disconnectWords = (service: string, account: string): ToolWords => {
  if (service === "transcription") {
    return { doing: "Turning off transcription", did: "Turned off transcription" };
  }
  const provider = service === "model" ? account : service;
  const what = Schema.is(ModelProvider)(provider)
    ? `your ${credentialNames[provider]}`
    : service === "model"
      ? "a model"
      : service === "search"
        ? "Parallel"
        : service === "telegram"
          ? "Telegram"
          : account || "Google";

  return { doing: `Disconnecting ${what}`, did: `Disconnected ${what}` };
};

export const toolWords = (name: string, args: unknown): ToolWords => {
  const arg = (key: string) => (Predicate.hasProperty(args, key) ? asString(args[key]) : "");

  switch (name) {
    case "workspace__shell":
      return {
        doing: "Running",
        did: "Ran",
        code: arg("command"),
        tally: counted("ran a command", (n) => `ran ${n} commands`),
      };
    case "workspace__read":
      return {
        doing: "Reading",
        did: "Read",
        code: arg("path"),
        tally: counted("read a file", (n) => `read ${n} files`),
      };
    case "workspace__write":
      return {
        doing: "Writing",
        did: "Wrote",
        code: arg("path"),
        tally: counted("wrote a file", (n) => `wrote ${n} files`),
      };
    case "workspace__edit":
      return {
        doing: "Editing",
        did: "Edited",
        code: arg("path"),
        tally: counted("edited a file", (n) => `edited ${n} files`),
      };
    case "thread__fetch_files":
      return {
        doing: "Getting your files",
        did: "Got your files",
        tally: counted("got your files", () => "got your files"),
      };
    case "thread__transcribe":
      return {
        doing: "Transcribing audio",
        did: "Transcribed audio",
        tally: counted("transcribed audio", () => "transcribed audio"),
      };
    case "web__fetch":
      return {
        doing: "Fetching",
        did: "Fetched",
        code: arg("url"),
        tally: counted("fetched a page", (n) => `fetched ${n} pages`),
      };
    case "web__search":
      return {
        doing: "Searching the web for",
        did: "Searched the web for",
        code: arg("objective"),
        tally: counted("searched the web", (n) => `searched the web ${times(n)}`),
      };
    case "settings__connect":
      return arg("service") === "model"
        ? { doing: "Connecting a model", did: "Connected a model" }
        : arg("service") === "telegram"
          ? { doing: "Connecting Telegram", did: "Connected Telegram" }
          : arg("service") === "transcription"
            ? { doing: "Turning on transcription", did: "Turned on transcription" }
            : arg("service") === "files"
              ? { doing: "Choosing where files are kept", did: "Chose where files are kept" }
              : arg("service") === "search"
                ? { doing: "Getting more web searches", did: "Got more web searches" }
                : { doing: "Connecting Google", did: "Connected Google" };
    case "machines__add":
      return { doing: "Adding a machine", did: "Added a machine" };
    case "settings__connect_ios":
      return { doing: "Connecting the Lumkin app", did: "Connected the Lumkin app" };
    case "settings__show_sign_ins":
      return {
        doing: "Finding where you're signed in",
        did: "Showed where you're signed in",
      };
    case "settings__invite_person":
      return { doing: `Inviting ${arg("name")}`, did: `Invited ${arg("name")}` };
    case "machines__list":
      return {
        doing: "Checking your machines",
        did: "Checked your machines",
        tally: counted("checked your machines", () => "checked your machines"),
      };
    case "machines__rename":
      return { doing: "Renaming a machine", did: "Renamed a machine" };
    case "machines__remove":
      return { doing: "Removing a machine", did: "Removed a machine" };
    case "thread__close_card":
      return { doing: "Closing a card", did: "Closed a card" };
    case "settings__disconnect":
      return disconnectWords(arg("service"), arg("account"));
    case "settings__request_permission":
      return permissionWords(arg("permission"));
    case "codemode":
      return scriptWords(arg("code"));
    case "current_time":
      return { doing: "Checking the time", did: "Checked the time" };
    case "settings__read":
      return {
        doing: "Checking your settings",
        did: "Checked your settings",
        tally: counted("checked your settings", () => "checked your settings"),
      };
    case "change_setting":
    case "settings__update":
      return {
        doing: "Changing a setting",
        did: "Changed a setting",
        tally: counted("changed a setting", (n) => `changed ${n} settings`),
      };
    case "thread__reply":
      return {
        doing: "Answering in a thread",
        did: "Answered in a thread",
        tally: counted("answered in a thread", (n) => `answered in ${n} threads`),
      };
    case "schedule__create_event_reminder":
    case "schedule__create_reminder":
      return {
        doing: "Setting a reminder",
        did: "Set a reminder",
        tally: counted("set a reminder", (n) => `set ${n} reminders`),
      };
    case "schedule__update_event_reminder":
    case "schedule__update_reminder":
      return { doing: "Changing a reminder", did: "Changed a reminder" };
    case "schedule__create_automation":
      return { doing: `Setting up ${arg("name")}`, did: `Set up ${arg("name")}` };
    case "schedule__list":
      return {
        doing: "Checking what's set up",
        did: "Checked what's set up",
        tally: counted("checked what's set up", () => "checked what's set up"),
      };
    case "schedule__update_automation":
      return { doing: "Changing what's set up", did: "Changed what's set up" };
    case "schedule__delete":
      return { doing: "Deleting what was set up", did: "Deleted what was set up" };
    case "calendar__create_event":
      return {
        doing: `Adding ${arg("title")} to your calendar`,
        did: `Added ${arg("title")} to your calendar`,
        tally: counted("added an event", (n) => `added ${n} events`),
      };
    case "calendar__list_events":
      return {
        doing: "Checking your calendar",
        did: "Checked your calendar",
        tally: counted("checked your calendar", () => "checked your calendar"),
      };
    case "calendar__update_event":
      return {
        doing: "Changing an event",
        did: "Changed an event",
        tally: counted("changed an event", (n) => `changed ${n} events`),
      };
    case "calendar__delete_event":
      return {
        doing: "Deleting an event",
        did: "Deleted an event",
        tally: counted("deleted an event", (n) => `deleted ${n} events`),
      };
    case "calendar__list_calendars":
      return {
        doing: "Checking your calendars",
        did: "Checked your calendars",
        tally: counted("checked your calendars", () => "checked your calendars"),
      };
    case "calendar__answer_invitation":
      return { doing: "Answering an invitation", did: "Answered an invitation" };
    case "calendar__set_main":
      return { doing: "Changing where new events go", did: "Changed where new events go" };
    case "calendar__share":
      return { doing: "Changing who sees a calendar", did: "Changed who sees a calendar" };
    case "history__query":
      return {
        doing: "Looking through your history",
        did: "Looked through your history",
        tally: counted("looked through your history", () => "looked through your history"),
      };
    case "thread__send_message":
      return {
        doing: "Sending a message",
        did: "Sent a message",
        tally: counted("sent a message", (n) => `sent ${n} messages`),
      };
    case "thread__send_files":
      return {
        doing: "Sending files",
        did: "Sent files",
        tally: counted("sent files", () => "sent files"),
      };
    case "outputs__read":
      return { doing: "Reading the output", did: "Read the output" };
    case "outputs__grep":
      return {
        doing: "Searching the output for",
        did: "Searched the output for",
        code: arg("pattern"),
        tally: counted("searched the output", (n) => `searched the output ${times(n)}`),
      };
    default:
      return {
        doing: "Using",
        did: "Used",
        code: name,
        tally: counted(`used ${name}`, () => `used ${name}`),
      };
  }
};

export const thoughtOf = (thinking: string) => {
  const [first = "", ...rest] = thinking.trim().split("\n");
  const heading = /^\*\*(.+)\*\*$/.exec(first.trim())?.[1] ?? /^#+\s+(.+)$/.exec(first.trim())?.[1];

  return heading === undefined
    ? { heading: null, text: thinking.trim() }
    : { heading: heading.trim(), text: rest.join("\n").trim() };
};

export const dayOf = (time: number, timeZone: string) =>
  DateTime.toEpochMillis(DateTime.startOf(DateTime.makeZonedUnsafe(time, { timeZone }), "day"));

type Tool = Extract<Item, { kind: "tool" }>;
type Responded = Extract<ThreadEvent, { type: "model-responded" }>;

const saidKey = ({ id, data }: Responded, index: number) =>
  `said-${id}-${data.content.length - index}`;

const sentKey = ({ id }: ThreadEvent) => `sent-${id}`;

export const project = (
  events: ReadonlyArray<ThreadEvent>,
  waiting: ReadonlyArray<Waiting>,
  timeZone: string,
  from?: number,
): Thread => {
  const items: Array<Item> = [];
  const tools = new Map<string, number>();
  let day = from;
  let working = false;
  let why: Why | null = null;

  const onDay = (time: number) => {
    if (dayOf(time, timeZone) !== day) {
      day = dayOf(time, timeZone);
      items.push({ kind: "day", key: `day-${day}`, day });
    }
  };

  const you = (queueId: string, content: Content, time: number, waiting = false) => {
    onDay(time);
    items.push({
      kind: "you",
      key: `you-${queueId}`,
      text: textOf(content),
      files: filesOf(content),
      time,
      ...(waiting ? { waiting } : {}),
    });
    working = true;
  };

  const updateTool = (id: string, change: (tool: Tool) => Tool) => {
    const at = tools.get(id);
    const tool = at === undefined ? undefined : items[at];
    if (at !== undefined && tool?.kind === "tool") {
      items[at] = change(tool);
    }
  };

  for (const event of events) {
    switch (event.type) {
      case "input":
        why = null;
        you(event.data.queueId, event.data.content, event.data.receivedAt);
        break;
      case "model-responded": {
        why = event.data.error ?? null;
        if (event.data.stopReason === "error") {
          break;
        }
        event.data.content.forEach((part, index) => {
          if (part.type === "thinking" && isStepPart(part)) {
            items.push({
              kind: "thought",
              key: `thought-${event.id}-${index}`,
              ...thoughtOf(part.thinking),
            });
          }
          if (part.type === "text" && part.text.trim() !== "") {
            items.push({ kind: "said", key: saidKey(event, index), text: part.text });
          }
          if (part.type === "toolCall" && isStepPart(part)) {
            tools.set(part.id, items.length);
            items.push({
              kind: "tool",
              key: `tool-${part.id}`,
              words: toolWords(part.name, part.arguments),
              state: "asked",
              outputIn: null,
              failed: false,
            });
          }
        });
        break;
      }
      case "tool-started":
        updateTool(event.data.toolCallId, (tool) => ({ ...tool, state: "running" }));
        break;
      case "tool-finished":
        updateTool(event.data.toolCallId, (tool) =>
          event.data.stopped === true
            ? { ...tool, state: "stopped" }
            : {
                ...tool,
                state: event.data.asked === true ? "waiting" : "done",
                outputIn: event.id,
                failed: event.data.isError,
              },
        );
        if (event.data.sent !== undefined) {
          items.push({ kind: "files", key: `files-${event.id}`, files: event.data.sent });
        }
        break;
      case "answered": {
        const { toolCallId, answer, connected } = event.data;
        const at = tools.get(toolCallId);
        const asked = at === undefined ? undefined : items[at];
        const did =
          connected === undefined
            ? asked?.kind === "tool"
              ? asked.words.did
              : null
            : connectedWords(connected);

        updateTool(toolCallId, (tool) =>
          answer === "declined"
            ? { ...tool, state: "skipped" }
            : {
                ...tool,
                state: "done",
                words:
                  connected === undefined || connected.kind === "permission" || did === null
                    ? tool.words
                    : { doing: tool.words.doing, did },
              },
        );
        if (answer === "connected" && did !== null) {
          items.push({ kind: "connected", key: `answered-${event.id}`, words: did });
        }
        break;
      }
      case "sent":
        onDay(event.createdAt);
        items.push({
          kind: "sent",
          key: sentKey(event),
          name: event.data.name ?? null,
          text: textOf(event.data.content),
          time: event.createdAt,
          event: event.data.event ?? null,
        });
        break;
      case "run-failed":
        onDay(event.createdAt);
        items.push({
          kind: "run-failed",
          key: `failed-${event.id}`,
          name: event.data.name,
          why: event.data.error ?? null,
        });
        break;
      case "turn-finished":
        working = false;
        if (event.data.reason === "failed") {
          items.push({ kind: "failed", key: `failed-${event.id}`, why });
        }
        if (event.data.reason === "stopped") {
          items.push({ kind: "stopped", key: `stopped-${event.id}` });
        }
        break;
      case "compacted":
        break;
    }
  }

  for (const message of waiting) {
    you(message.id, message.content, message.createdAt, true);
  }

  const last = items.at(-1);
  if (working && !(last?.kind === "tool" && (last.state === "asked" || last.state === "running"))) {
    items.push({ kind: "pending", key: `pending-${items.length}` });
  }

  return { items, working };
};

export interface Exchange {
  readonly key: string;
  readonly items: ReadonlyArray<Item>;
}

export const exchanges = (items: ReadonlyArray<Item>): ReadonlyArray<Exchange> => {
  const all: Array<Exchange> = [];
  let current: Array<Item> = [];

  items.forEach((item, index) => {
    const before = items[index - 1]?.kind;
    const starts =
      index === 0 ||
      item.kind === "day" ||
      (item.kind === "you" && before !== "day" && before !== "you");

    if (starts) {
      const first = item.kind === "day" ? (items[index + 1] ?? item) : item;
      current = [];
      all.push({ key: `exchange-${first.key}`, items: current });
    }
    current.push(item);
  });

  return all;
};

export interface Sent {
  readonly key: string;
  readonly text: string;
  readonly files: ReadonlyArray<typeof StoredFile.Type>;
  readonly queueId: string | null;
  readonly time: number | null;
}

export const withSent = (
  items: ReadonlyArray<Item>,
  sent: ReadonlyArray<Sent>,
  now: number,
  timeZone: string,
  from?: number,
): ReadonlyArray<Item> => {
  const unclaimed = new Set(sent);
  const claim = (item: Item): Item => {
    if (item.kind !== "you") {
      return item;
    }
    const mine =
      sent.find((each) => unclaimed.has(each) && `you-${each.queueId}` === item.key) ??
      sent.find((each) => unclaimed.has(each) && each.queueId === null && each.text === item.text);
    if (mine === undefined) {
      return item;
    }
    unclaimed.delete(mine);
    return { ...item, key: mine.key };
  };
  const shown = items.map(claim);
  let day = shown.findLast((item) => item.kind === "day")?.day ?? from;
  const waiting = [...unclaimed].flatMap((each): Array<Item> => {
    const on = dayOf(each.time ?? now, timeZone);
    const you: Item = {
      kind: "you",
      key: each.key,
      text: each.text,
      files: each.files,
      time: each.time,
    };
    if (on === day) {
      return [you];
    }
    day = on;
    return [{ kind: "day", key: `day-${on}`, day: on }, you];
  });
  const working = shown.at(-1)?.kind === "pending" ? 1 : 0;

  return [
    ...shown.slice(0, shown.length - working),
    ...waiting,
    ...shown.slice(shown.length - working),
  ];
};

const isStep = (item: Item): item is Step =>
  item.kind === "thought" || item.kind === "tool" || item.kind === "said";

const fold = (stretch: ReadonlyArray<Item>, running: boolean): ReadonlyArray<Item> => {
  const last = stretch.findLastIndex((item) => isStep(item) && item.kind !== "said");
  if (last === -1) {
    return stretch;
  }
  const inside = (item: Item, index: number) => isStep(item) && index <= last;
  const steps = stretch.filter((item, index): item is Step => inside(item, index));
  const pending = running ? stretch.find((item) => item.kind === "pending") : undefined;
  const after = stretch.filter((item, index) => !inside(item, index) && item !== pending);

  return [
    {
      kind: "steps",
      key: `steps-${steps[0]?.key ?? ""}`,
      steps,
      running,
      pending: pending?.key ?? null,
    },
    ...after,
  ];
};

export const folded = (items: ReadonlyArray<Item>, working: boolean): ReadonlyArray<Item> => {
  const all: Array<Item> = [];
  let stretch: Array<Item> = [];

  for (const item of items) {
    if (
      item.kind === "you" ||
      item.kind === "day" ||
      item.kind === "connected" ||
      item.kind === "files" ||
      item.kind === "sent" ||
      item.kind === "run-failed"
    ) {
      all.push(...fold(stretch, false), item);
      stretch = [];
    } else {
      stretch.push(item);
    }
  }

  return [...all, ...fold(stretch, working)];
};

export const runningStep = (steps: ReadonlyArray<Step>) => {
  const calls = steps.filter((step) => step.kind === "tool");

  return (
    calls.find(({ state }) => state === "running") ??
    calls.find(({ state }) => state === "asked") ??
    null
  );
};

const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

export const summaryOf = (steps: ReadonlyArray<Step>) => {
  const tallies = new Map<string, { readonly tally: Tally; count: number }>();

  const count = (tally: Tally) => {
    const found = tallies.get(tally.one);
    if (found === undefined) {
      tallies.set(tally.one, { tally, count: 1 });
    } else {
      found.count += 1;
    }
  };

  for (const step of steps) {
    if (step.kind === "tool") {
      if (step.state === "skipped" || step.state === "waiting") {
        const how = step.state === "skipped" ? "skipped" : "asked about";
        const said = `${how} ${lowerFirst(step.words.doing.replace(/ for$/, ""))}`;
        count(counted(said, () => said));
        continue;
      }
      const did = lowerFirst(step.words.did);
      count(step.words.tally ?? counted(did, () => did));
    }
  }

  const parts = [...tallies.values()].map(({ tally, count }) =>
    count === 1 ? tally.one : tally.many(count),
  );
  const shown =
    parts.length > 3
      ? `${parts.slice(0, 3).join(", ")} and ${parts.length - 3} more`
      : parts.join(", ");
  return shown === "" ? "Thought it over" : shown.charAt(0).toUpperCase() + shown.slice(1);
};

const lastWordsOf = (event: ThreadEvent) => {
  if (event.type === "sent") {
    return sentKey(event);
  }
  if (event.type !== "model-responded") {
    return undefined;
  }
  const last = event.data.content.findLastIndex(
    (part) => part.type === "text" && part.text.trim() !== "",
  );
  return last === -1 ? undefined : saidKey(event, last);
};

export const replyKeys = (events: ReadonlyArray<ThreadEvent>): ReadonlyMap<string, string> =>
  new Map(
    events.flatMap((event): Array<[string, string]> => {
      const key = lastWordsOf(event);
      return key === undefined ? [] : [[key, event.id]];
    }),
  );

export const isAnswer = (event: ThreadEvent) =>
  event.type === "sent" || (event.type === "model-responded" && event.data.stopReason === "stop");

export const firstNew = (
  items: ReadonlyArray<Item>,
  events: ReadonlyArray<ThreadEvent>,
  after: number,
): string | null => {
  const order = new Map(events.map(({ id, seq }) => [id, seq]));
  const calls = new Map(
    events.flatMap((event) =>
      event.type === "model-responded"
        ? event.data.content.flatMap((part) =>
            part.type === "toolCall" ? [[part.id, event.seq] as const] : [],
          )
        : [],
    ),
  );
  const orderOf = (key: string): number | undefined => {
    const own = /^(?:said|sent|files|thought|failed|stopped)-([\da-f-]{36})/.exec(key);
    const tool = /^tool-(.+)$/.exec(key);
    const steps = /^steps-(.+)$/.exec(key);

    return own !== null
      ? order.get(own[1] ?? "")
      : tool !== null
        ? calls.get(tool[1] ?? "")
        : steps !== null
          ? orderOf(steps[1] ?? "")
          : undefined;
  };

  return items.find((item) => (orderOf(item.key) ?? 0) > after)?.key ?? null;
};

export const threadLines = (
  events: ReadonlyArray<ThreadEvent>,
  threads: ReadonlyArray<ThreadOn>,
  sent: ReadonlyArray<Sent>,
): ReadonlyMap<string, ThreadOn> => {
  const byId = new Map(events.map((event) => [event.id, event]));

  return new Map(
    threads.flatMap((thread): Array<[string, ThreadOn]> => {
      const event = byId.get(thread.parentEventId);
      if (event?.type === "input") {
        const mine = sent.find(({ queueId }) => queueId === event.data.queueId);
        return [[mine?.key ?? `you-${event.data.queueId}`, thread]];
      }
      const key = event === undefined ? undefined : lastWordsOf(event);
      return key === undefined ? [] : [[key, thread]];
    }),
  );
};

export const parentOf = (parent: ThreadEvent, timeZone: string): ReadonlyArray<Item> =>
  project([parent], [], timeZone).items.filter(
    (item) => item.kind === "you" || item.kind === "said" || item.kind === "sent",
  );
