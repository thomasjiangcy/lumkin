import { DateTime } from "effect";

import { type ThreadOn as ThreadOnSchema, type Waiting as WaitingMessage } from "@lumkin/api";
import type { Content, File, StoredFile } from "@lumkin/api/content.ts";
import {
  isReply,
  type ThreadEvent as ThreadEventSchema,
  turnFinished,
  type UpcomingEvent,
} from "@lumkin/api/events.ts";
import { isStepPart } from "@lumkin/api/steps.ts";
import { capital } from "@lumkin/words/capital.ts";
import type { Why } from "@lumkin/words/failures.ts";
import { words } from "#words.ts";
import { connectedWords, plain, type ToolWords, toolWords } from "./tool-words.ts";

type Waiting = typeof WaitingMessage.Type;
type ThreadEvent = typeof ThreadEventSchema.Type;
export type ThreadOn = typeof ThreadOnSchema.Type;
export type Attachment = typeof File.Type;

export interface Asked {
  readonly text: string;
  readonly files: ReadonlyArray<typeof StoredFile.Type>;
}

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
  | { readonly kind: "said"; readonly key: string; readonly seq: number; readonly text: string }
  | {
      readonly kind: "files";
      readonly key: string;
      readonly seq: number;
      readonly files: ReadonlyArray<typeof StoredFile.Type>;
    }
  | { readonly kind: "held"; readonly key: string; readonly seq: number; readonly id: string }
  | {
      readonly kind: "sent";
      readonly key: string;
      readonly seq: number;
      readonly automationId: string | null;
      readonly name: string | null;
      readonly text: string;
      readonly time: number;
      readonly event: typeof UpcomingEvent.Type | null;
    }
  | {
      readonly kind: "thought";
      readonly key: string;
      readonly seq: number;
      readonly heading: string | null;
      readonly text: string;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly seq: number;
      readonly words: ToolWords;
      readonly state: "asked" | "running" | "waiting" | "done" | "stopped" | "skipped";
      readonly outputIn: string | null;
      readonly thread: string | null;
      readonly failed: boolean;
    }
  | { readonly kind: "connected"; readonly key: string; readonly words: string }
  | { readonly kind: "pending"; readonly key: string; readonly doing: ToolWords | null }
  | {
      readonly kind: "failed";
      readonly key: string;
      readonly seq: number;
      readonly why: Why | null;
      readonly refused: Asked | null;
    }
  | {
      readonly kind: "run-failed";
      readonly key: string;
      readonly seq: number;
      readonly name: string;
      readonly why: Why | null;
    }
  | { readonly kind: "stopped"; readonly key: string; readonly seq: number }
  | {
      readonly kind: "steps";
      readonly key: string;
      readonly seq: number;
      readonly steps: ReadonlyArray<Step>;
      readonly running: boolean;
      readonly pending: string | null;
    };

export type Step = Extract<Item, { kind: "thought" | "tool" }>;

export interface Thread {
  readonly items: ReadonlyArray<Item>;
  readonly working: boolean;
}

export const textOf = (content: Content) =>
  content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

const filesOf = (content: Content) => content.filter((part) => part.type === "file");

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
  `said-${id}-${data.content.slice(index).filter(({ type }) => type === "text").length}`;

const sentKey = ({ id }: ThreadEvent) => `sent-${id}`;

export const project = (
  events: ReadonlyArray<ThreadEvent>,
  waiting: ReadonlyArray<Waiting>,
  timeZone: string,
  from?: number,
): Thread => {
  const items: Array<Item> = [];
  const tools = new Map<string, number>();
  const passed = new Set<Item>();
  let day = from;
  let working = false;
  let replied = false;
  let why: Why | null = null;
  let asked: Array<Content> = [];

  const onDay = (time: number) => {
    if (dayOf(time, timeZone) !== day) {
      day = dayOf(time, timeZone);
      items.push({ kind: "day", key: `day-${day}`, day });
    }
  };

  const refused = (): Asked | null => {
    const text = asked
      .map(textOf)
      .filter((each) => each.trim() !== "")
      .join("\n\n");
    const files = asked.flatMap(filesOf).filter((file) => "hash" in file);

    return why?.reason === "ContentPolicyError" && (text !== "" || files.length > 0)
      ? { text, files }
      : null;
  };

  const you = (queueId: string, content: Content, time: number, waiting = false) => {
    const before = items.findLastIndex(({ kind }) => kind === "failed");
    const failed = items[before];

    if (failed?.kind === "failed") {
      items[before] = { ...failed, refused: null };
    }
    for (const at of tools.values()) {
      const tool = items[at];

      if (tool?.kind === "tool" && tool.state === "running") {
        passed.add(tool);
      }
    }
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
    replied = false;
  };

  const updateTool = (id: string, change: (tool: Tool) => Tool) => {
    const at = tools.get(id);
    const tool = at === undefined ? undefined : items[at];
    if (at !== undefined && tool?.kind === "tool") {
      items[at] = change(tool);
    }
  };

  const aboveCards = () => items.findLastIndex(({ kind }) => kind !== "held") + 1;

  const catchUp = (id: string, seq: number) => {
    const tool = items[tools.get(id) ?? -1];

    if (tool?.kind === "tool" && passed.has(tool)) {
      const at = aboveCards();

      tools.set(id, at);
      items.splice(at, 0, { ...tool, seq });
    }
  };

  for (const event of events) {
    switch (event.type) {
      case "input":
        why = null;
        if (event.data.authorName === undefined && event.data.automationId === undefined) {
          asked.push(event.data.content);
        }
        you(event.data.queueId, event.data.content, event.data.receivedAt);
        break;
      case "model-responded": {
        why = event.data.error ?? null;
        replied = isReply(event.data);
        if (event.data.stopReason === "error") {
          break;
        }
        event.data.content.forEach((part, index) => {
          if (part.type === "thinking" && isStepPart(part)) {
            items.push({
              kind: "thought",
              key: `thought-${event.id}-${index}`,
              seq: event.seq,
              ...thoughtOf(part.thinking),
            });
          }
          if (part.type === "text" && part.text.trim() !== "") {
            items.splice(aboveCards(), 0, {
              kind: "said",
              key: saidKey(event, index),
              seq: event.seq,
              text: part.text,
            });
          }
          if (part.type === "toolCall" && isStepPart(part)) {
            tools.set(part.id, items.length);
            items.push({
              kind: "tool",
              key: `tool-${part.id}`,
              seq: event.seq,
              words: toolWords(part.name, part.arguments),
              state: "asked",
              outputIn: null,
              thread: null,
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
        replied = false;
        catchUp(event.data.toolCallId, event.seq);
        updateTool(event.data.toolCallId, (tool) =>
          event.data.stopped === true
            ? { ...tool, state: "stopped" }
            : event.data.skipped === true
              ? { ...tool, state: "skipped" }
              : {
                  ...tool,
                  state: event.data.asked === true ? "waiting" : "done",
                  outputIn: event.id,
                  thread: event.data.thread ?? null,
                  failed: event.data.isError,
                },
        );
        if (event.data.sent !== undefined) {
          items.push({
            kind: "files",
            key: `files-${event.id}`,
            seq: event.seq,
            files: event.data.sent,
          });
        }
        if (event.data.held !== undefined) {
          items.push({
            kind: "held",
            key: `held-${event.data.held}`,
            seq: event.seq,
            id: event.data.held,
          });
        }
        break;
      case "answered": {
        const { toolCallId, answer, connected } = event.data;
        const at = tools.get(toolCallId);
        const asked = at === undefined ? undefined : items[at];
        const did =
          connected === undefined
            ? asked?.kind === "tool"
              ? plain(asked.words.done, asked.words.code)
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
                    : { doing: tool.words.doing, done: did },
              },
        );
        if (answer === "connected" && did !== null) {
          items.push({ kind: "connected", key: `answered-${event.id}`, words: capital(did) });
        }
        break;
      }
      case "sent":
        onDay(event.createdAt);
        if (event.data.card !== undefined) {
          items.push({
            kind: "held",
            key: `held-${event.data.card.id}`,
            seq: event.seq,
            id: event.data.card.id,
          });
          break;
        }
        items.push({
          kind: "sent",
          key: sentKey(event),
          seq: event.seq,
          automationId: event.data.automationId ?? null,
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
          seq: event.seq,
          name: event.data.name,
          why: event.data.error ?? null,
        });
        break;
      case "turn-finished":
        working = false;
        if (event.data.reason === "failed") {
          items.push({
            kind: "failed",
            key: `failed-${event.id}`,
            seq: event.seq,
            why,
            refused: refused(),
          });
        }
        asked = [];
        if (event.data.reason === "stopped") {
          items.push({ kind: "stopped", key: `stopped-${event.id}`, seq: event.seq });
        }
        break;
      case "compacted":
        break;
    }
  }

  for (const message of waiting) {
    you(message.id, message.content, message.createdAt, true);
  }

  const shown = items.filter((item) => !passed.has(item));
  const last = shown.at(-1);
  const isLastToRun = last?.kind === "tool" && (last.state === "asked" || last.state === "running");
  const doing = replied
    ? ([...tools.values()]
        .map((at) => items[at])
        .findLast((item) => item?.kind === "tool" && item.state === "running") ?? null)
    : null;

  if (working && (doing !== null || (!replied && !isLastToRun))) {
    shown.push({
      kind: "pending",
      key: `pending-${shown.length}`,
      doing: doing?.kind === "tool" ? doing.words : null,
    });
  }

  return { items: shown, working };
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
  readonly arrived: boolean;
}

export const markArrived = <A extends Sent>(
  sent: ReadonlyArray<A>,
  events: ReadonlyArray<ThreadEvent>,
): ReadonlyArray<A> => {
  if (sent.every(({ arrived }) => arrived)) {
    return sent;
  }
  const inThread = new Set(
    events.flatMap((event) => (event.type === "input" ? [event.data.queueId] : [])),
  );

  return sent.map((each) =>
    each.queueId !== null && inThread.has(each.queueId) ? { ...each, arrived: true } : each,
  );
};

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
  const missing = [...unclaimed].filter(({ arrived }) => !arrived);
  const waiting = missing.flatMap((each): Array<Item> => {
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

const isStep = (item: Item): item is Step => item.kind === "thought" || item.kind === "tool";

const fold = (stretch: ReadonlyArray<Item>, working: boolean): ReadonlyArray<Item> => {
  const all: Array<Item> = [];
  let steps: Array<Step> = [];

  const close = (running: boolean, pending: string | null = null) => {
    const [first] = steps;

    if (first !== undefined) {
      const { key, seq } = first;
      all.push({ kind: "steps", key: `steps-${key}`, seq, steps, running, pending });
    }
    steps = [];
  };

  for (const item of stretch) {
    if (isStep(item)) {
      steps.push(item);
    } else if (item.kind === "pending" && steps.length > 0) {
      close(true, item.key);
    } else {
      close(false);
      all.push(item);
    }
  }
  close(working);

  return all;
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
      item.kind === "held" ||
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

const summarised = ({ words: said, state }: Extract<Step, { kind: "tool" }>) => {
  const step = plain(said.doing, said.code);

  return state === "skipped"
    ? { once: words.summarySkipped({ step }) }
    : state === "waiting"
      ? { once: words.summaryAsked({ step }) }
      : state === "running"
        ? { once: step }
        : { once: said.once ?? plain(said.done, said.code), several: said.several };
};

export const summaryOf = (steps: ReadonlyArray<Step>) => {
  const kinds = new Map<string, { readonly several: ToolWords["several"]; count: number }>();

  for (const step of steps) {
    if (step.kind === "tool") {
      const { once, several } = summarised(step);
      const found = kinds.get(once);

      if (found === undefined) {
        kinds.set(once, { several, count: 1 });
      } else {
        found.count += 1;
      }
    }
  }
  const said = [...kinds].map(([once, { several, count }]) =>
    count === 1 || several === undefined ? once : several(count),
  );
  const [first = words.summaryThoughtItOver, ...others] = said.slice(0, 3);
  const listed = others.reduce((steps, step) => words.summaryList({ steps, step }), first);

  return capital(
    said.length > 3 ? words.summaryMore({ steps: listed, count: said.length - 3 }) : listed,
  );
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

export const isAnswer = (event: ThreadEvent) =>
  event.type === "sent" || (event.type === "model-responded" && isReply(event.data));

export const replyKeys = (events: ReadonlyArray<ThreadEvent>): ReadonlyMap<string, string> =>
  new Map(
    events.filter(isAnswer).flatMap((event): Array<[string, string]> => {
      const key = lastWordsOf(event);
      return key === undefined ? [] : [[key, event.id]];
    }),
  );

const turnsToKeep = 50;
const mostTurns = 75;

const beforeLast = (turns: number, events: ReadonlyArray<ThreadEvent>) => {
  const ends = events.flatMap(({ type }, index) => (type === turnFinished ? [index] : []));

  return events.slice(0, (ends.at(-1 - turns) ?? -1) + 1);
};

export const isOverfull = (events: ReadonlyArray<ThreadEvent>, readUpTo: number) =>
  beforeLast(mostTurns, events).length > 0 &&
  beforeLast(turnsToKeep, events).every(({ seq }) => seq <= readUpTo);

export const latestTurns = (events: ReadonlyArray<ThreadEvent>) => {
  const gone = beforeLast(turnsToKeep, events);
  const last = gone.at(-1);

  return last === undefined ? null : { events: events.slice(gone.length), earlier: last.seq + 1 };
};

export const firstNew = (items: ReadonlyArray<Item>, after: number): string | null =>
  items.find((item) => "seq" in item && item.seq > after)?.key ?? null;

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
