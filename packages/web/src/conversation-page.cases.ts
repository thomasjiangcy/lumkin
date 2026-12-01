import { Case } from "@effect/ui/testing";
import { Stream, type Schema } from "effect";

import {
  needsKeyResult,
  stoppedResult,
  type PlainEvent as PlainEventSchema,
} from "@lumkin/api/events.ts";
import { ConversationPage, ReadMain } from "./conversation-page.ts";

type PlainEvent = typeof PlainEventSchema.Type;
// An event before the server numbers it.
type Unnumbered = PlainEvent extends infer E
  ? E extends PlainEvent
    ? Omit<E, "id" | "threadId">
    : never
  : never;
type Part = Extract<PlainEvent, { type: "model-responded" }>["data"]["content"][number];
type Tool = readonly [name: string, args: Schema.Json, output: string];

// 8:15 on Tuesday 1 December 2026, in Tokyo.
const timeZone = "Asia/Tokyo";
const minute = 60_000;
const today = Date.UTC(2026, 10, 30, 15);
const props = { now: today + (8 * 60 + 15) * minute, timeZone, touch: false };

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const text = (text: string) => [{ type: "text" as const, text }];

/** A thread's events, numbered in order as the server would. */
const log = (events: ReadonlyArray<Unnumbered>): Array<PlainEvent> =>
  events.map((event, index) => ({ ...event, id: index + 1, threadId: 1 }));

const input = (queueId: number, said: string, at: number): Unnumbered => ({
  type: "input",
  data: { queueId, receivedAt: at, content: text(said) },
  createdAt: at,
});

const responded = (content: ReadonlyArray<Part>, at: number): Unnumbered => ({
  type: "model-responded",
  data: {
    api: "a",
    provider: "p",
    model: "m",
    content,
    usage,
    stopReason: content.some((part) => part.type === "toolCall") ? "toolUse" : "stop",
  },
  createdAt: at,
});

const call = (id: string, [name, args]: Tool): Part => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});

const started = (id: string, [name, args]: Tool, at: number): Unnumbered => ({
  type: "tool-started",
  data: { toolCallId: id, name, arguments: args },
  createdAt: at,
});

const finished = (reason: "done" | "failed" | "stopped", at: number): Unnumbered => ({
  type: "turn-finished",
  data: { reason },
  createdAt: at,
});

let queueId = 0;

/** One exchange: a message, the tools Lumkin used for it, and its reply. */
const exchange = (
  at: number,
  said: string,
  tools: ReadonlyArray<Tool>,
  reply: string,
): Array<Unnumbered> => {
  const id = ++queueId;
  const callId = (index: number) => `call-${id}-${index}`;

  return [
    input(id, said, at),
    ...(tools.length === 0
      ? []
      : [
          responded(
            tools.map((tool, i) => call(callId(i), tool)),
            at + 2000,
          ),
        ]),
    ...tools.flatMap((tool, index): Array<Unnumbered> => [
      started(callId(index), tool, at + 2100),
      {
        type: "tool-finished",
        data: { toolCallId: callId(index), content: text(tool[2]), isError: false },
        createdAt: at + 2600,
      },
    ]),
    responded(text(reply), at + 5000),
    finished("done", at + 5100),
  ];
};

const note =
  "# Karuizawa, 12 to 14 December\n\n## Getting there\n\n## Where to stay\n\n## Things to do";

const history = [
  ...exchange(
    today - (4 * 60 + 18) * minute,
    "Can you start a notes file for the Karuizawa trip?",
    [["write_file", { path: "notes/karuizawa.md", content: note }, "Wrote 64 bytes."]],
    "Started `notes/karuizawa.md` with three headings: **Getting there**, **Where to stay** and **Things to do**. Tell me what to add whenever it comes up.",
  ),
  ...exchange(
    today + (7 * 60 + 58) * minute,
    "What's the time in Tokyo right now?",
    [["current_time", {}, "2026-12-01T07:58:00.000+09:00"]],
    "It's 7:58 on Tuesday morning in Tokyo.",
  ),
  ...exchange(
    today + (8 * 60 + 4) * minute,
    "Add to the notes: Hakutaka 555 leaves Tokyo at 9:04 and gets in at 10:06. Book seats a week ahead.",
    [
      ["read_file", { path: "notes/karuizawa.md" }, note],
      ["write_file", { path: "notes/karuizawa.md", content: "…" }, "Wrote 151 bytes."],
    ],
    "Added under **Getting there**:\n\n- Hakutaka 555, Tokyo 9:04, arriving Karuizawa 10:06\n- Book seats a week ahead, by 5 December\n\nThe other two headings are still empty.",
  ),
];

const lastSaid =
  "Add to the notes: Hakutaka 555 leaves Tokyo at 9:04 and gets in at 10:06. Book seats a week ahead.";
const asked = today + (8 * 60 + 14) * minute;
const reading: Tool = ["read_file", { path: "notes/karuizawa.md" }, ""];

const working = [
  ...history,
  input(99, "What's still missing from the notes?", asked),
  responded([call("call-working", reading)], asked + 1500),
  started("call-working", reading, asked + 1600),
];

const failed = [
  ...history,
  input(99, "Read me the trip notes", asked),
  finished("failed", asked + 14_000),
];

const running: Tool = ["shell", { command: "du -sh ~/Pictures" }, ""];

// Stopped while a command ran.
const stopped = [
  ...history,
  input(99, "How much space do my photos take?", asked),
  responded([call("call-stopped", running)], asked + 1500),
  started("call-stopped", running, asked + 1600),
  {
    type: "tool-finished",
    data: { toolCallId: "call-stopped", content: text(stoppedResult), isError: true },
    createdAt: asked + 9000,
  },
  finished("stopped", asked + 9000),
] satisfies Array<Unnumbered>;

type Ask = { id: number; connection: "model" | "search"; rejected: boolean };

const showing = (
  events: ReadonlyArray<Unnumbered>,
  connected = true,
  asks: ReadonlyArray<Ask> = [],
) => ReadMain.toLayer(() => Stream.make({ events: log(events), waiting: [], asks, connected }));

type Model = typeof ConversationPage.model.Type;
const model = (changes: Partial<Model>): Model => ({
  open: [],
  draft: "",
  notice: null,
  sent: [],
  count: 0,
  atLatest: true,
  stopping: false,
  keys: {},
  giving: null,
  choices: {},
  choosing: null,
  signingIn: null,
  ...changes,
});

const searching: Tool = ["web_search", { query: "ryokan with onsen near Naka-Karuizawa" }, ""];

// Lumkin tried to search the web without a key, so it asked for one and stopped.
const needsKey = [
  ...history,
  input(99, "Find a ryokan with an onsen near Naka-Karuizawa for the 12th to the 14th", asked),
  responded([call("call-search", searching)], asked + 1500),
  {
    type: "tool-finished",
    data: { toolCallId: "call-search", content: text(needsKeyResult), isError: true },
    createdAt: asked + 1600,
  },
  finished("done", asked + 1600),
] satisfies Array<Unnumbered>;

const modelAsk: Ask = { id: 1, connection: "model", rejected: false };
const keyAsk: Ask = { id: 2, connection: "search", rejected: false };

const link = "https://auth.openai.com/api/accounts/authorize?client_id=dynamic_agent_client";
const pasted = "http://127.0.0.1:1455/auth/callback?code=ac_5Kx2&state=Zq81";
const signingIn = (changes: Partial<NonNullable<Model["signingIn"]>>): Model["signingIn"] => ({
  ask: 1,
  provider: "chatgpt",
  url: link,
  answer: "",
  finishing: false,
  failed: false,
  ...changes,
});

// Each is at /__workbench/ConversationPage/<key> while `pnpm workbench` runs.
export const ConversationPageCases = Case.make(ConversationPage, {
  empty: { props, layer: showing([]) },
  // Before a model is connected: the first card, and a message sent meanwhile waits.
  "needs-model": { props, layer: showing([], true, [modelAsk]) },
  "needs-key": { props, layer: showing(needsKey, true, [keyAsk]) },
  "signing-in-link-coming": {
    props,
    model: model({ signingIn: signingIn({ url: null }) }),
    layer: showing([], true, [modelAsk]),
  },
  "signing-in": {
    props,
    model: model({ signingIn: signingIn({}) }),
    layer: showing([], true, [modelAsk]),
  },
  "signing-in-pasted": {
    props: { ...props, touch: true },
    model: model({ signingIn: signingIn({ answer: pasted }) }),
    layer: showing([], true, [modelAsk]),
  },
  "signing-in-finishing": {
    props,
    model: model({ signingIn: signingIn({ answer: pasted, finishing: true }) }),
    layer: showing([], true, [modelAsk]),
  },
  "signing-in-failed": {
    props,
    model: model({ signingIn: signingIn({ url: link, failed: true }) }),
    layer: showing([], true, [modelAsk]),
  },
  "needs-key-typed": {
    props,
    model: model({ keys: { 2: "sk-or-v1-8f2c0a" } }),
    layer: showing(needsKey, true, [keyAsk]),
  },
  "needs-key-giving": {
    props,
    model: model({ keys: { 2: "sk-or-v1-8f2c0a" }, giving: 2 }),
    layer: showing(needsKey, true, [keyAsk]),
  },
  "needs-model-choosing": {
    props,
    model: model({ choosing: 1 }),
    layer: showing([], true, [modelAsk]),
  },
  // On a phone, the list is a sheet from the bottom.
  "needs-model-sheet": {
    props: { ...props, touch: true },
    model: model({ choosing: 1 }),
    layer: showing([], true, [modelAsk]),
  },
  "needs-key-sheet": {
    props: { ...props, touch: true },
    model: model({ choosing: 2 }),
    layer: showing(needsKey, true, [keyAsk]),
  },
  "needs-key-vercel": {
    props,
    model: model({ choices: { 2: "vercel" } }),
    layer: showing(needsKey, true, [keyAsk]),
  },
  "key-rejected": { props, layer: showing(needsKey, true, [{ ...keyAsk, rejected: true }]) },
  conversation: { props, layer: showing(history) },
  working: { props, layer: showing(working) },
  failed: { props, layer: showing(failed) },
  stopped: { props, layer: showing(stopped) },
  "working-writing": {
    props,
    model: model({ draft: "Also look at the ryokan" }),
    layer: showing(working),
  },
  offline: { props, layer: showing(history, false) },
  "tool-open": { props, model: model({ open: ["tool-call-3-0"] }), layer: showing(history) },
  writing: {
    props,
    model: model({
      draft: "Also: the ryokan in Naka-Karuizawa,\nbooked for two nights from the 12th.",
    }),
    layer: showing(history),
  },
  "not-sent": {
    props,
    model: model({
      draft: "Book the Hakutaka seats",
      notice: "That didn't send. Check your connection, and try again.",
    }),
    layer: showing(history),
  },
  // Sent here: at the top with room below, at once, and still once the thread has it.
  sending: {
    props,
    model: model({
      sent: [
        { key: "sent-1", text: "What's still missing from the notes?", queueId: null, time: null },
      ],
      count: 1,
    }),
    layer: showing(history),
  },
  "just-sent": {
    props,
    model: model({
      sent: [{ key: "sent-1", text: lastSaid, queueId: 3, time: today + (8 * 60 + 4) * minute }],
      count: 1,
    }),
    layer: showing(history),
  },
  "scrolled-up": { props, model: model({ atLatest: false }), layer: showing(history) },
});
