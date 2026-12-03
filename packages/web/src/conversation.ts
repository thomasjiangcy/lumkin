import { DateTime, Predicate } from "effect";

import type { Waiting as WaitingMessage } from "@lumkin/api";
import type { Content } from "@lumkin/api/content.ts";
import { stoppedResult, type PlainEvent as PlainEventSchema } from "@lumkin/api/events.ts";

type Waiting = typeof WaitingMessage.Type;
type PlainEvent = typeof PlainEventSchema.Type;

/** What a tool line says while the tool runs, and once it has. `code` is shown as code after. */
export interface ToolWords {
  readonly doing: string;
  readonly did: string;
  readonly code?: string;
}

/** One thing on the page. Its key stays the same as more events arrive, so nothing shown moves. */
export type Item =
  | { readonly kind: "day"; readonly key: string; readonly day: number }
  // A message sent from this page has no time until the thread has it.
  | {
      readonly kind: "you";
      readonly key: string;
      readonly text: string;
      readonly time: number | null;
    }
  | { readonly kind: "said"; readonly key: string; readonly text: string }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly words: ToolWords;
      // Asked for, then running, then done or stopped partway. Only a done tool has output.
      readonly state: "asked" | "running" | "done" | "stopped";
      readonly output: string;
      readonly failed: boolean;
    }
  | { readonly kind: "pending"; readonly key: string }
  | { readonly kind: "failed"; readonly key: string; readonly why: Why | null }
  | { readonly kind: "stopped"; readonly key: string };

/** Why the last model call of a failed turn failed, and whose model it was. */
export interface Why {
  readonly api: string;
  readonly provider: string;
  readonly reason: string | null;
  readonly message: string;
  readonly resetAt: number | null;
}

export interface Conversation {
  readonly items: ReadonlyArray<Item>;
  /** Lumkin has something it hasn't finished: a message it hasn't answered, or a turn going on. */
  readonly working: boolean;
}

const textOf = (content: Content) =>
  content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

const asString = (value: unknown) => (typeof value === "string" ? value : "");

/** Plain words for each of Lumkin's tools, from what it was asked to do. */
export const toolWords = (name: string, args: unknown): ToolWords => {
  const arg = (key: string) => (Predicate.hasProperty(args, key) ? asString(args[key]) : "");

  switch (name) {
    case "shell":
      return { doing: "Running", did: "Ran", code: arg("command") };
    case "read_file":
      return { doing: "Reading", did: "Read", code: arg("path") };
    case "write_file":
      return { doing: "Writing", did: "Wrote", code: arg("path") };
    case "edit_file":
      return { doing: "Editing", did: "Edited", code: arg("path") };
    case "web_fetch":
      return { doing: "Fetching", did: "Fetched", code: arg("url") };
    case "web_search":
      return {
        doing: "Searching the web for",
        did: "Searched the web for",
        code: arg("objective"),
      };
    case "current_time":
      return { doing: "Checking the time", did: "Checked the time" };
    case "read_output":
      return { doing: "Reading the output", did: "Read the output" };
    case "grep_output":
      return {
        doing: "Searching the output for",
        did: "Searched the output for",
        code: arg("pattern"),
      };
    default:
      return { doing: "Using", did: "Used", code: name };
  }
};

/** When the day that `time` is in began, in `timeZone`. */
export const dayOf = (time: number, timeZone: string) =>
  DateTime.toEpochMillis(DateTime.startOf(DateTime.makeZonedUnsafe(time, { timeZone }), "day"));

type Tool = Extract<Item, { kind: "tool" }>;

/**
 * What the page shows, built from the thread's events and the messages still waiting. Failed
 * model calls are retried and never shown, and neither is the model's thinking. A waiting
 * message is shown the same as one taken in.
 */
export const project = (
  events: ReadonlyArray<PlainEvent>,
  waiting: ReadonlyArray<Waiting>,
  timeZone: string,
): Conversation => {
  const items: Array<Item> = [];
  const tools = new Map<string, number>();
  let day: number | undefined;
  let working = false;
  let why: Why | null = null;

  // Keyed by the message's place in the queue, so it stays put once a worker takes it in.
  const you = (queueId: number, content: Content, time: number) => {
    if (dayOf(time, timeZone) !== day) {
      day = dayOf(time, timeZone);
      items.push({ kind: "day", key: `day-${day}`, day });
    }
    items.push({ kind: "you", key: `you-${queueId}`, text: textOf(content), time });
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
          if (part.type === "text" && part.text.trim() !== "") {
            items.push({ kind: "said", key: `said-${event.id}-${index}`, text: part.text });
          }
          if (part.type === "toolCall") {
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

          return event.data.isError && output === stoppedResult
            ? { ...tool, state: "stopped" }
            : { ...tool, state: "done", output, failed: event.data.isError };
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
    you(message.id, message.content, message.createdAt);
  }

  // A running tool already says that Lumkin is working.
  const last = items.at(-1);
  if (working && !(last?.kind === "tool" && (last.state === "asked" || last.state === "running"))) {
    items.push({ kind: "pending", key: "pending" });
  }

  return { items, working };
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
  let day = shown.findLast((item) => item.kind === "day")?.day;
  const waiting = [...unclaimed].flatMap((each): Array<Item> => {
    const on = dayOf(each.time ?? now, timeZone);
    const you: Item = { kind: "you", key: each.key, text: each.text, time: each.time };
    if (on === day) {
      return [you];
    }
    day = on;
    return [{ kind: "day", key: `day-${on}`, day: on }, you];
  });
  // Ahead of Lumkin's light, where the thread puts a message that waits.
  const working = shown.at(-1)?.kind === "pending" ? 1 : 0;

  return [
    ...shown.slice(0, shown.length - working),
    ...waiting,
    ...shown.slice(shown.length - working),
  ];
};
