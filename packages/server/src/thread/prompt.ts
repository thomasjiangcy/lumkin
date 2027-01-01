import { Prompt, Tool as AiTool, Toolkit } from "effect/ai";

import type { RepliedTo } from "@lumkin/api/events.ts";
import { messagesFrom } from "#prompt/entries.ts";
import type { Earlier, Entry, Message, Request, ToolResult } from "#prompt/request.ts";
import { render } from "#prompt/sections.ts";
import type { notRun } from "#prompt/texts.ts";
import { noteFrom } from "#prompt/told.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import type { Loaded } from "./attachments.ts";
import type { Event } from "./events.ts";
import { usedBeforeRefusal, withoutRefused } from "./refused.ts";

export const toToolkit = (tools: ReadonlyArray<RegisteredTool>) =>
  Toolkit.make(
    ...tools.map(({ name, description, parameters }) =>
      AiTool.make(name, { description, parameters }),
    ),
  );

export type Fork = { readonly threadId: string; readonly parentEventId: string };

const earlier = (events: ReadonlyArray<Event>, eventId: string): Earlier => {
  const parent = events.find(({ id }) => id === eventId);
  const asked = events.findLast(
    ({ seq, type }) => type === "input" && parent !== undefined && seq <= parent.seq,
  );

  return parent?.type === "input"
    ? { kind: "message", id: parent.seq }
    : parent?.type === "sent"
      ? { kind: "sent", sent: parent.data }
      : { kind: "reply", to: asked?.seq };
};

const inputOf = (events: ReadonlyArray<Event>, queueId: string | undefined) =>
  events.find((event) => event.type === "input" && event.data.queueId === queueId);

const whatWasRepliedTo = (
  events: ReadonlyArray<Event>,
  { queueId, eventId, ...words }: typeof RepliedTo.Type,
): Message["repliedTo"] => {
  const found = events.find(({ id }) => id === eventId) ?? inputOf(events, queueId);

  return { ...words, ...(found === undefined ? {} : { which: earlier(events, found.id) }) };
};

type Instructions = Extract<Event, { type: "instructions" }>;

export const sinceCompacted = (events: ReadonlyArray<Event>) =>
  events.slice(events.findLastIndex(({ type }) => type === "compacted") + 1);

export const toldSince = (events: ReadonlyArray<Event>): ReadonlyArray<Instructions> =>
  sinceCompacted(events).filter((event) => event.type === "instructions");

export const pinnedAtStart = (events: ReadonlyArray<Event>) =>
  sinceCompacted(events).find((event) => event.type === "pinned-notes");

export const inPrompt = (events: ReadonlyArray<Event>) => {
  const latest = events.findLast((event) => event.type === "compacted");

  return {
    summary: latest?.data.summary,
    recent: latest?.data.recent,
    kept: withoutRefused(events).filter(
      (event) =>
        event.type !== "compacted" && (latest === undefined || event.seq > latest.data.upTo),
    ),
  };
};

const timeZonesOf = (events: ReadonlyArray<Event>) => {
  const recorded = events.flatMap((event) =>
    event.type === "instructions" && event.data.timeZone !== undefined ? [event.data.timeZone] : [],
  );
  const timeZones = new Map<string, string>();
  let current = recorded[0] ?? "";
  let unanswered: Array<string> = [];

  for (const event of events) {
    if (event.type === "input" || event.type === "reacted") {
      timeZones.set(event.id, current);
      unanswered.push(event.id);
    } else if (event.type === "model-responded") {
      unanswered = [];
    } else if (event.type === "instructions") {
      current = event.data.timeZone ?? current;
      for (const id of unanswered) {
        timeZones.set(id, current);
      }
    }
  }

  return timeZones;
};

interface Options {
  readonly ask?: string;
  readonly workspace?: boolean;
  readonly fork?: Fork | undefined;
}

const requestFrom = (
  events: ReadonlyArray<Event>,
  { ask, workspace = false, fork }: Options = {},
): Request => {
  const told = toldSince(events);
  const [first] = told;

  if (first === undefined) {
    throw new Error("The thread has no instructions");
  }
  const entries: Array<Entry> = [];
  let calls: ReadonlyArray<{ readonly id: string; readonly name: string }> = [];
  const started = new Set<string>();
  const finished = new Map<string, ToolResult["outcome"]>();
  const names = new Map<string, string>();

  const isRunning = (id: string) => everFinished.has(id) || at > lastTurnOver;

  const answerCalls = (why: keyof typeof notRun = "unknown") => {
    if (calls.length === 0) {
      return;
    }
    entries.push({
      kind: "tool-results",
      results: calls.map(({ id, name }) => ({
        id,
        name,
        outcome:
          finished.get(id) ?? (isRunning(id) ? "running" : started.has(id) ? "started" : why),
      })),
    });
    calls = [];
    started.clear();
    finished.clear();
  };

  const add = (entry: Entry, why?: keyof typeof notRun) => {
    answerCalls(why);
    entries.push(entry);
  };

  const timeZones = timeZonesOf(events);
  const { summary, recent, kept } = inPrompt(events);
  const refused = usedBeforeRefusal(events);
  const everFinished = new Set(
    kept.flatMap((event) => (event.type === "tool-finished" ? [event.data.toolCallId] : [])),
  );
  const lastTurnOver = kept.findLastIndex(({ type }) => type === "turn-finished");
  let at = -1;
  const threadStarts = fork && events.find(({ threadId }) => threadId === fork.threadId);
  let noted = fork === undefined;

  const addFork = () => {
    if (!noted && fork !== undefined) {
      add({ kind: "side-thread", from: earlier(events, fork.parentEventId) });
      noted = true;
    }
  };

  const pinned = pinnedAtStart(events);

  if (summary !== undefined) {
    add({ kind: "summary", text: summary });
  }
  if (pinned !== undefined) {
    add({ kind: "pinned-notes", notes: pinned.data.notes });
  }
  if (recent !== undefined) {
    add({ kind: "recent", timeZone: first.data.timeZone ?? "", recent });
  }
  if (summary !== undefined || recent !== undefined) {
    if (threadStarts !== undefined && !kept.includes(threadStarts)) {
      addFork();
    }
  }

  for (const event of kept) {
    at += 1;
    if (event === threadStarts) {
      addFork();
    }

    switch (event.type) {
      case "input": {
        const {
          authorId,
          authorName,
          automationId,
          forwardedFrom,
          repliedTo,
          corrects,
          receivedAt,
          content,
          recent,
          arrivals,
          background,
          whileWorking,
        } = event.data;

        add(
          {
            kind: "message",
            id: event.seq,
            at: receivedAt,
            timeZone: timeZones.get(event.id) ?? "",
            ...(authorName === undefined ? {} : { guest: { id: authorId, name: authorName } }),
            automationId,
            forwardedFrom,
            ...(repliedTo === undefined ? {} : { repliedTo: whatWasRepliedTo(events, repliedTo) }),
            ...(corrects === undefined ? {} : { corrects: { id: inputOf(events, corrects)?.seq } }),
            content,
            recent,
            arrivals,
            background,
            whileWorking,
          },
          "wroteAgain",
        );
        break;
      }
      case "model-responded": {
        const { content, stopReason } = event.data;

        if (stopReason === "error") {
          break;
        }
        add({ kind: "reply", content });
        calls = content.flatMap((part) =>
          part.type === "toolCall" ? [{ id: part.id, name: part.name }] : [],
        );
        calls.forEach(({ id, name }) => names.set(id, name));
        break;
      }
      case "tool-started":
        started.add(event.data.toolCallId);
        break;
      case "tool-finished": {
        const { toolCallId: id, content } = event.data;

        if (calls.some((call) => call.id === id)) {
          finished.set(id, event.data);
        } else {
          add({ kind: "late-result", id, name: names.get(id), content });
        }
        break;
      }
      case "answered":
        add({ kind: "answer", card: event.data.toolCallId, result: event.data.result });
        break;
      case "sent":
        add({ kind: "sent", sent: event.data });
        break;
      case "run-failed":
        add({
          kind: "failed-run",
          automationId: event.data.automationId,
          name: event.data.name,
        });
        break;
      case "nook-result":
        add({ kind: "nook-result", result: event.data });
        break;
      case "script-failed":
        add({ kind: "failed-script", script: event.data });
        break;
      case "browser-returned":
        add({ kind: "returned-browser", page: event.data.page });
        break;
      case "reacted": {
        const { authorId, authorName, to, reaction, receivedAt } = event.data;

        add({
          kind: "reaction",
          at: receivedAt,
          timeZone: timeZones.get(event.id) ?? "",
          ...(authorName === undefined ? {} : { guest: { id: authorId, name: authorName } }),
          to: whatWasRepliedTo(events, to) ?? {},
          reaction,
        });
        break;
      }
      case "turn-finished": {
        const used = refused.get(event.id);

        if (used !== undefined) {
          add({ kind: "refused", used });
        } else if (event.data.reason === "stopped") {
          add({ kind: "stopped" }, "stopped");
        } else if (event.data.reason === "failed") {
          answerCalls("failed");
        }
        break;
      }
      case "instructions": {
        const before = told[told.indexOf(event) - 1];

        if (before !== undefined && noteFrom(before.data, event.data) !== "") {
          add({ kind: "changes", before: before.data, now: event.data });
        }
        break;
      }
      case "notes-found":
        if (event.data.added.length > 0) {
          add({ kind: "notes", notes: event.data.added });
        }
        break;
      case "pinned-notes":
      case "compacted":
        break;
    }
  }

  answerCalls();
  addFork();

  if (ask !== undefined) {
    add({ kind: "ask", text: ask });
  }

  return { system: first.data.sections, hasWorkspace: workspace, entries };
};

export const buildPrompt = (
  events: ReadonlyArray<Event>,
  { files = new Map(), ...options }: Options & { readonly files?: Loaded } = {},
): Prompt.Prompt => {
  const request = requestFrom(events, options);

  return Prompt.make([
    { role: "system", content: render(request.system) },
    ...messagesFrom(request, files),
  ]);
};
