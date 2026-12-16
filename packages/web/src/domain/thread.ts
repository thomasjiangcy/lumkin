import { DateTime, Predicate } from "effect";

import {
  type Ask as AskSchema,
  Capability,
  connectedAccount,
  declinedResult,
  notSwitchedResult,
  type ThreadOn as ThreadOnSchema,
  type Waiting as WaitingMessage,
} from "@lumkin/api";
import type { Content, File } from "@lumkin/api/content.ts";
import { stoppedResult, type PlainEvent as PlainEventSchema } from "@lumkin/api/events.ts";

type Waiting = typeof WaitingMessage.Type;
type Ask = typeof AskSchema.Type;
type PlainEvent = typeof PlainEventSchema.Type;
export type ThreadOn = typeof ThreadOnSchema.Type;
export type Attachment = typeof File.Type;

/**
 * What a tool line says while the tool runs, and once it has. `code` is shown as code after. In a
 * turn's summary, `tally` counts the calls, or else `did` says it once.
 */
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

/** One thing on the page. Its key stays the same as more events arrive, so nothing shown moves. */
export type Item =
  | { readonly kind: "day"; readonly key: string; readonly day: number }
  // A message sent from this page has no time until the thread has it.
  | {
      readonly kind: "you";
      readonly key: string;
      readonly text: string;
      readonly files: ReadonlyArray<Attachment>;
      readonly time: number | null;
    }
  | { readonly kind: "said"; readonly key: string; readonly text: string }
  // What the model thought, under the heading its summary starts with, when it has one.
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
      // Asked for, then running, then done or stopped partway. Only a done tool has output. One
      // waiting needs the owner to connect something first, and is skipped if they don't.
      readonly state: "asked" | "running" | "waiting" | "done" | "stopped" | "skipped";
      readonly output: string;
      readonly failed: boolean;
    }
  // Under the calls waiting on it, asking the owner to connect what they need.
  | {
      readonly kind: "ask";
      readonly key: string;
      readonly capability: Ask["capability"];
      readonly toolCallIds: ReadonlyArray<string>;
      // For Google: whether Lumkin's client is made, whether an account is connected already, and
      // an account to sign in to again.
      readonly clientSaved: boolean;
      readonly adding: boolean;
      readonly account: string | null;
      // For a model: the connected one to switch to, once the owner says so.
      readonly switching: NonNullable<Ask["switching"]> | null;
      readonly bot: string | null;
    }
  // Where an ask was, once the owner connected what it asked for from this page.
  | {
      readonly kind: "connected";
      readonly key: string;
      readonly capability: Ask["capability"];
    }
  | { readonly kind: "pending"; readonly key: string }
  | { readonly kind: "failed"; readonly key: string; readonly why: Why | null }
  | { readonly kind: "stopped"; readonly key: string }
  // What Lumkin did for a message, as one line. While the turn runs, it took over the wait.
  | {
      readonly kind: "steps";
      readonly key: string;
      readonly steps: ReadonlyArray<Step>;
      readonly running: boolean;
      readonly pending: string | null;
    };

export type Step = Extract<Item, { kind: "thought" | "tool" | "said" }>;

/** Why the last model call of a failed turn failed, and whose model it was. */
export interface Why {
  readonly api: string;
  readonly provider: string;
  readonly reason: string | null;
  readonly message: string;
  readonly resetAt: number | null;
}

export interface Thread {
  readonly items: ReadonlyArray<Item>;
  /** Lumkin has something it hasn't finished: a message it hasn't answered, or a turn going on. */
  readonly working: boolean;
}

const textOf = (content: Content) =>
  content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

const filesOf = (content: Content) => content.filter((part) => part.type === "file");

const asString = (value: unknown) => (typeof value === "string" ? value : "");

const serviceNames = [
  ["gmail", "Gmail"],
  ["calendar", "your calendar"],
] as const;

// Which services a script uses, from what it calls, until each call is a line of its own.
const scriptWords = (code: string): ToolWords => {
  const used = serviceNames
    .filter(([service]) => new RegExp(`\\b${service}\\.\\w+\\s*\\(`).test(code))
    .map(([, name]) => name)
    .join(" and ");

  return used === ""
    ? {
        doing: "Running a script",
        did: "Ran a script",
        tally: counted("ran a script", (n) => `ran ${n} scripts`),
      }
    : { doing: `Using ${used}`, did: `Used ${used}` };
};

/** Plain words for each of Lumkin's tools, from what it was asked to do. */
export const toolWords = (name: string, args: unknown): ToolWords => {
  const arg = (key: string) => (Predicate.hasProperty(args, key) ? asString(args[key]) : "");

  switch (name) {
    case "shell":
      return {
        doing: "Running",
        did: "Ran",
        code: arg("command"),
        tally: counted("ran a command", (n) => `ran ${n} commands`),
      };
    case "read_file":
      return {
        doing: "Reading",
        did: "Read",
        code: arg("path"),
        tally: counted("read a file", (n) => `read ${n} files`),
      };
    case "write_file":
      return {
        doing: "Writing",
        did: "Wrote",
        code: arg("path"),
        tally: counted("wrote a file", (n) => `wrote ${n} files`),
      };
    case "edit_file":
      return {
        doing: "Editing",
        did: "Edited",
        code: arg("path"),
        tally: counted("edited a file", (n) => `edited ${n} files`),
      };
    case "web_fetch":
      return {
        doing: "Fetching",
        did: "Fetched",
        code: arg("url"),
        tally: counted("fetched a page", (n) => `fetched ${n} pages`),
      };
    case "web_search":
      return {
        doing: "Searching the web for",
        did: "Searched the web for",
        code: arg("objective"),
        tally: counted("searched the web", (n) => `searched the web ${times(n)}`),
      };
    case "connect":
      return arg("service") === "model"
        ? { doing: "Connecting a model", did: "Connected a model" }
        : arg("service") === "telegram"
          ? { doing: "Connecting Telegram", did: "Connected Telegram" }
          : { doing: "Connecting Google", did: "Connected Google" };
    case "codemode":
      return scriptWords(arg("code"));
    case "current_time":
      return { doing: "Checking the time", did: "Checked the time" };
    case "change_setting":
      return {
        doing: "Changing a setting",
        did: "Changed a setting",
        tally: counted("changed a setting", (n) => `changed ${n} settings`),
      };
    case "reply_in_thread":
      return {
        doing: "Answering in a thread",
        did: "Answered in a thread",
        tally: counted("answered in a thread", (n) => `answered in ${n} threads`),
      };
    case "read_output":
      return { doing: "Reading the output", did: "Read the output" };
    case "grep_output":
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

/** A thinking summary's own heading, such as `**Planning the search**`, and the rest of it. */
export const thoughtOf = (thinking: string) => {
  const [first = "", ...rest] = thinking.trim().split("\n");
  const heading = /^\*\*(.+)\*\*$/.exec(first.trim())?.[1] ?? /^#+\s+(.+)$/.exec(first.trim())?.[1];

  return heading === undefined
    ? { heading: null, text: thinking.trim() }
    : { heading: heading.trim(), text: rest.join("\n").trim() };
};

/** When the day that `time` is in began, in `timeZone`. */
export const dayOf = (time: number, timeZone: string) =>
  DateTime.toEpochMillis(DateTime.startOf(DateTime.makeZonedUnsafe(time, { timeZone }), "day"));

type Tool = Extract<Item, { kind: "tool" }>;

/**
 * What the page shows, built from the thread's events, the messages still waiting, and what the
 * thread is asking the owner to connect. Failed model calls are retried and never shown. Thinking
 * is shown only when the provider gave its words. A waiting message is shown the same as one taken
 * in.
 */
export const project = (
  events: ReadonlyArray<PlainEvent>,
  waiting: ReadonlyArray<Waiting>,
  timeZone: string,
  asks: ReadonlyArray<Ask> = [],
  // The day it carries on from, already said above it, as a thread does from its message.
  from?: number,
): Thread => {
  const items: Array<Item> = [];
  const tools = new Map<string, number>();
  let day = from;
  let working = false;
  let why: Why | null = null;

  // Keyed by the message's place in the queue, so it stays put once a worker takes it in.
  const you = (queueId: number, content: Content, time: number) => {
    if (dayOf(time, timeZone) !== day) {
      day = dayOf(time, timeZone);
      items.push({ kind: "day", key: `day-${day}`, day });
    }
    items.push({
      kind: "you",
      key: `you-${queueId}`,
      text: textOf(content),
      files: filesOf(content),
      time,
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
        const { api, provider, error } = event.data;
        why =
          error === undefined
            ? null
            : {
                api,
                provider,
                reason: error.reason ?? null,
                message: error.message,
                resetAt: error.resetAt ?? null,
              };
        if (event.data.stopReason === "error") {
          break;
        }
        event.data.content.forEach((part, index) => {
          if (part.type === "thinking" && part.thinking.trim() !== "") {
            items.push({
              kind: "thought",
              key: `thought-${event.id}-${index}`,
              ...thoughtOf(part.thinking),
            });
          }
          if (part.type === "text" && part.text.trim() !== "") {
            items.push({ kind: "said", key: `said-${event.id}-${index}`, text: part.text });
          }
          // Its thread's line, under the message, says it.
          if (part.type === "toolCall" && part.name !== "reply_in_thread") {
            tools.set(part.id, items.length);
            items.push({
              kind: "tool",
              key: `tool-${part.id}`,
              words: toolWords(part.name, part.arguments),
              state: "asked",
              output: "",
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
        updateTool(event.data.toolCallId, (tool) => {
          const output = textOf(event.data.content);

          if (event.data.isError && output === stoppedResult) {
            return { ...tool, state: "stopped" };
          }
          if (
            event.data.isError &&
            (output === notSwitchedResult ||
              Capability.literals.some((capability) => output === declinedResult(capability)))
          ) {
            return { ...tool, state: "skipped" };
          }
          const account = connectedAccount(output);

          return {
            ...tool,
            ...(account === null ? {} : { words: { ...tool.words, did: `Connected ${account}` } }),
            state: "done",
            output,
            failed: event.data.isError,
          };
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

  // One card for all the calls that need the same thing, after the last of them.
  const first = asks.find(({ toolCallId }) => tools.has(toolCallId));
  const asking = asks.filter(
    ({ toolCallId, capability, switching }) =>
      tools.has(toolCallId) && capability === first?.capability && switching === first.switching,
  );
  for (const { toolCallId } of asking) {
    updateTool(toolCallId, (tool) => ({ ...tool, state: "waiting" }));
  }
  if (first !== undefined) {
    const after = Math.max(...asking.map(({ toolCallId }) => tools.get(toolCallId) ?? 0));
    items.splice(after + 1, 0, {
      kind: "ask",
      key: `ask-${first.toolCallId}`,
      capability: first.capability,
      toolCallIds: asking.map(({ toolCallId }) => toolCallId),
      clientSaved: first.clientSaved ?? false,
      adding: first.adding ?? false,
      account: first.account ?? null,
      switching: first.switching ?? null,
      bot: first.bot ?? null,
    });
  }

  for (const message of waiting) {
    you(message.id, message.content, message.createdAt);
  }

  // A running tool already says that Lumkin is working, and an ask that it waits on the owner.
  const last = items.at(-1);
  if (
    working &&
    last?.kind !== "ask" &&
    !(last?.kind === "tool" && (last.state === "asked" || last.state === "running"))
  ) {
    // Keyed by its place, so each wait is a line of its own.
    items.push({ kind: "pending", key: `pending-${items.length}` });
  }

  return { items, working };
};

/** An ask the owner answered by connecting from this page, and the first call it was for. */
export interface Connected {
  readonly key: string;
  readonly toolCallId: string;
  readonly capability: Ask["capability"];
}

/**
 * The items, with the ask that was connected from this page said to be connected, ahead of the
 * first call it was for, where it stays once the thread no longer asks.
 */
export const withConnected = (
  items: ReadonlyArray<Item>,
  connected: Connected | null,
): ReadonlyArray<Item> => {
  if (connected === null) {
    return items;
  }
  const { key, toolCallId, capability } = connected;
  const without = items.filter((item) => item.key !== key);
  const at = without.findIndex((item) => item.key === `tool-${toolCallId}`);

  return at === -1
    ? without
    : [...without.slice(0, at), { kind: "connected", key, capability }, ...without.slice(at)];
};

/** A message and what came of it: from the message, or the day line before it, to the next. */
export interface Exchange {
  readonly key: string;
  readonly items: ReadonlyArray<Item>;
}

/**
 * The items, in exchanges. Messages sent one after another share one. An exchange is keyed by its
 * first message, so it stays the same as it grows, and when a day line comes in ahead of it.
 */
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

/** A message sent from this page. It has its place in the queue once the server has it. */
export interface Sent {
  readonly key: string;
  readonly text: string;
  readonly files: ReadonlyArray<Attachment>;
  readonly queueId: number | null;
  // When the server received it.
  readonly time: number | null;
}

/**
 * The items, with each message sent from this page shown at once and under its own key, which it
 * keeps once the thread has it, so it doesn't move or arrive twice. Before its place in the queue
 * is known, the thread's copy is the message with the same text that no other has claimed.
 */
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
  // Under a day line when it starts a new day, as the thread will have it. Until the server says
  // when it got the message, that's taken to be now.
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
  // Ahead of Lumkin's flame, where the thread puts a message that waits.
  const working = shown.at(-1)?.kind === "pending" ? 1 : 0;

  return [
    ...shown.slice(0, shown.length - working),
    ...waiting,
    ...shown.slice(shown.length - working),
  ];
};

const isStep = (item: Item): item is Step =>
  item.kind === "thought" || item.kind === "tool" || item.kind === "said";

// What came after a message: its steps folded into one line, and what's left after it.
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

/**
 * The items, with what Lumkin did for each message folded into one line: its thoughts, tool calls
 * and what it said between them. Only the answer after the last of them stays out, with anything
 * that needs the owner and how the turn ended.
 */
export const folded = (items: ReadonlyArray<Item>, working: boolean): ReadonlyArray<Item> => {
  const all: Array<Item> = [];
  let stretch: Array<Item> = [];

  for (const item of items) {
    if (item.kind === "you" || item.kind === "day") {
      all.push(...fold(stretch, false), item);
      stretch = [];
    } else {
      stretch.push(item);
    }
  }

  return [...all, ...fold(stretch, working)];
};

/**
 * The step a running turn shows: of the calls not done yet, one running, else one waiting on the
 * owner, else the next to start. Without any, it's thinking.
 */
export const runningStep = (steps: ReadonlyArray<Step>) => {
  const calls = steps.filter((step) => step.kind === "tool");

  return (
    calls.find(({ state }) => state === "running") ??
    calls.find(({ state }) => state === "waiting") ??
    calls.find(({ state }) => state === "asked") ??
    null
  );
};

const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/**
 * What a finished turn did, in a line: each kind of call counted, in the order it first came, the
 * first three of them.
 */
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
      if (step.state === "skipped") {
        const skipped = `skipped ${lowerFirst(step.words.doing.replace(/ for$/, ""))}`;
        count(counted(skipped, () => skipped));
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

// The key of a reply's last words, which a thread on it goes under.
const lastWordsOf = (event: PlainEvent) => {
  if (event.type !== "model-responded") {
    return undefined;
  }
  const last = event.data.content.findLastIndex(
    (part) => part.type === "text" && part.text.trim() !== "",
  );
  return last === -1 ? undefined : `said-${event.id}-${last}`;
};

/** Lumkin's replies by the key of their last words, each with its message in the log. */
export const replyKeys = (events: ReadonlyArray<PlainEvent>): ReadonlyMap<string, number> =>
  new Map(
    events.flatMap((event): Array<[string, number]> => {
      const key = lastWordsOf(event);
      return key === undefined ? [] : [[key, event.id]];
    }),
  );

/** One of Lumkin's answers, which can be news to the owner: the response that ends its turn. */
export const isAnswer = (event: PlainEvent) =>
  event.type === "model-responded" && event.data.stopReason === "stop";

/**
 * Where a "New" rule goes: the key of the first item of Lumkin's from after the event with the id
 * `after`. Nothing, with none.
 */
export const firstNew = (
  items: ReadonlyArray<Item>,
  events: ReadonlyArray<PlainEvent>,
  after: number,
): string | null => {
  const calls = new Map(
    events.flatMap((event) =>
      event.type === "model-responded"
        ? event.data.content.flatMap((part) =>
            part.type === "toolCall" ? [[part.id, event.id] as const] : [],
          )
        : [],
    ),
  );
  const eventOf = (key: string): number | undefined => {
    const own = /^(?:said|thought|failed|stopped)-(\d+)/.exec(key);
    const tool = /^tool-(.+)$/.exec(key);
    const steps = /^steps-(.+)$/.exec(key);

    return own !== null
      ? Number(own[1])
      : tool !== null
        ? calls.get(tool[1] ?? "")
        : steps !== null
          ? eventOf(steps[1] ?? "")
          : undefined;
  };

  return items.find((item) => (eventOf(item.key) ?? 0) > after)?.key ?? null;
};

/**
 * Each thread by the key of the line it goes under. Your message is under the key it was sent from
 * this page with, if it was. A reply of Lumkin's is under the last of its words.
 */
export const threadLines = (
  events: ReadonlyArray<PlainEvent>,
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

/** The message a thread is on, as main shows it: your words and files, or Lumkin's words. */
export const parentOf = (
  events: ReadonlyArray<PlainEvent>,
  parentEventId: number,
  timeZone: string,
): ReadonlyArray<Item> =>
  project(
    events.filter(({ id }) => id === parentEventId),
    [],
    timeZone,
  ).items.filter((item) => item.kind === "you" || item.kind === "said");
