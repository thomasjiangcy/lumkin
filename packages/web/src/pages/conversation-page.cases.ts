import { Case } from "@effect/ui/testing";
import { Stream, type Schema } from "effect";

import { declinedResult } from "@lumkin/api";
import { stoppedResult, type PlainEvent as PlainEventSchema } from "@lumkin/api/events.ts";
import { ReadMain } from "#queries/read-main.ts";
import { ConversationPage } from "./conversation-page.ts";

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
const props = { now: today + (8 * 60 + 15) * minute, timeZone, enterSends: true };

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

// Taken in, and nothing from the model yet.
const waiting = [...history, input(99, "What's still missing from the notes?", asked)];

const working = [
  ...history,
  input(99, "What's still missing from the notes?", asked),
  responded([call("call-working", reading)], asked + 1500),
  started("call-working", reading, asked + 1600),
];

// Lines too long for one line: a search that's done, and a command still running.
const searchingLong: Tool = [
  "web_search",
  {
    objective:
      "Find today's current weather and forecast for San Francisco, California, including rain timing",
    queries: ["sf weather today", "san francisco forecast"],
  },
  "[1] San Francisco, CA 7-Day Forecast\nhttps://forecast.weather.gov/MapClick.php?lat=37.7749&lon=-122.4194\nRain likely before 11am, then a chance of showers. High near 59.",
];
const sizing: Tool = [
  "shell",
  {
    command:
      "du -sh ~/Pictures/2026 ~/Pictures/Lightroom ~/Downloads/*.zip ~/Movies/Exports | sort -rh | head -5",
  },
  "",
];
const longLines = [
  ...history,
  input(99, "What's the weather in SF today, and how much space do my photos take?", asked),
  responded([call("call-long-search", searchingLong)], asked + 1500),
  started("call-long-search", searchingLong, asked + 1600),
  {
    type: "tool-finished",
    data: { toolCallId: "call-long-search", content: text(searchingLong[2]), isError: false },
    createdAt: asked + 4000,
  } satisfies Unnumbered,
  responded([call("call-long-sizing", sizing)], asked + 6000),
  started("call-long-sizing", sizing, asked + 6100),
];

const failed = [
  ...history,
  input(99, "Read me the trip notes", asked),
  finished("failed", asked + 14_000),
];

type Error = NonNullable<Extract<Unnumbered, { type: "model-responded" }>["data"]["error"]>;

/** A turn whose last model call failed, on the Claude plan unless `api` says otherwise. */
const failedWith = (error: Error, api = "claude-code", provider = "anthropic") => [
  ...history,
  input(99, "Read me the trip notes", asked),
  {
    type: "model-responded",
    data: { api, provider, model: "m", content: [], usage, stopReason: "error", error },
    createdAt: asked + 9000,
  } satisfies Unnumbered,
  finished("failed", asked + 9000),
];

const hours = 60 * minute;
const limit = (resetAt: number): Error => ({
  message: "You've hit your 5-hour limit · resets 3pm (Asia/Tokyo)",
  retryable: false,
  reason: "QuotaExhaustedError",
  resetAt,
});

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

const searching: Tool = [
  "web_search",
  {
    objective: "Find what's on at Kyoto Concert Hall this weekend",
    queries: ["Kyoto Concert Hall this weekend"],
  },
  "[1] Kyoto Concert Hall: Concerts this week\nhttps://www.kyoto-ongakudo.jp/",
];
const concerts = "Kyoto Concert Hall";

// The search waits for the owner to connect it.
const askingToSearch = [
  ...history,
  input(99, "What's on at Kyoto Concert Hall this weekend?", asked),
  responded([call("call-search", searching)], asked + 1500),
  started("call-search", searching, asked + 1600),
];
const searchAsks = [{ toolCallId: "call-search", capability: "search" as const }];

// Connected from the card, and the same search ran.
const searched = [
  ...askingToSearch,
  {
    type: "tool-finished",
    data: { toolCallId: "call-search", content: text(searching[2]), isError: false },
    createdAt: asked + 30_000,
  } satisfies Unnumbered,
  responded(
    text(
      `On Saturday the Kyoto Symphony plays Sibelius at 2pm in the main hall. Sunday has a chamber recital in Ensemble Hall Murata at 3pm. Both are listed on ${concerts}'s site.`,
    ),
    asked + 34_000,
  ),
  finished("done", asked + 34_100),
];

// Thought before searching and again before answering, from the Claude plan's summaries.
const thinking = (thinking: string): Part => ({ type: "thinking", thinking });
const thought = [
  ...history,
  input(99, "What's on at Kyoto Concert Hall this weekend?", asked),
  responded(
    [
      thinking(
        "**Searching for concert listings**\n\nThe owner wants this weekend's concerts at Kyoto Concert Hall. The hall's own site lists them, so I'll search for its schedule rather than a ticketing site.",
      ),
      call("call-search", searching),
    ],
    asked + 1500,
  ),
  started("call-search", searching, asked + 1600),
  {
    type: "tool-finished",
    data: { toolCallId: "call-search", content: text(searching[2]), isError: false },
    createdAt: asked + 4000,
  } satisfies Unnumbered,
  responded(
    [
      thinking(
        "**Picking out the weekend**\n\nThe schedule has Saturday's symphony in the main hall and Sunday's recital in Ensemble Hall Murata. Friday's event is a rehearsal, so I'll leave it out.",
      ),
      thinking("**Checking times**"),
      ...text(
        `On Saturday the Kyoto Symphony plays Sibelius at 2pm in the main hall. Sunday has a chamber recital in Ensemble Hall Murata at 3pm. Both are listed on ${concerts}'s site.`,
      ),
    ],
    asked + 8000,
  ),
  finished("done", asked + 8100),
];

// Not now, and the model answered without searching.
const declinedSearch = [
  ...askingToSearch,
  {
    type: "tool-finished",
    data: {
      toolCallId: "call-search",
      content: text(declinedResult("search")),
      isError: true,
    },
    createdAt: asked + 20_000,
  } satisfies Unnumbered,
  responded(
    text(
      "I can't look that up without web search. Kyoto Concert Hall's own site lists the weekend's concerts, under Schedule.",
    ),
    asked + 23_000,
  ),
  finished("done", asked + 23_100),
];

// A new message while the card was open, which counts as Not now.
const messagedWhileAsking = [
  ...askingToSearch,
  input(100, "Actually, never mind. What's left to pack?", asked + 15_000),
  {
    type: "tool-finished",
    data: {
      toolCallId: "call-search",
      content: text(declinedResult("search")),
      isError: true,
    },
    createdAt: asked + 15_100,
  } satisfies Unnumbered,
  responded(
    text("Nothing is in the notes about packing yet. Want me to start a list?"),
    asked + 18_000,
  ),
  finished("done", asked + 18_100),
];

// Stopped while the card was open.
const stoppedWhileAsking = [
  ...askingToSearch,
  {
    type: "tool-finished",
    data: { toolCallId: "call-search", content: text(stoppedResult), isError: true },
    createdAt: asked + 20_000,
  } satisfies Unnumbered,
  finished("stopped", asked + 20_000),
];

// Pictures are served from src/workbench/files while `pnpm workbench` runs.
const file = (hash: string, name: string, mediaType: string, size: number) => ({
  type: "file" as const,
  hash,
  name,
  mediaType,
  size,
});
const dusk = file("dusk", "asama-at-dusk.jpg", "image/jpeg", 2_400_000);
const larches = file("larches", "larches.jpg", "image/jpeg", 3_100_000);
const quote = file("quote", "hotel-quote.pdf", "application/pdf", 184_000);
const packing = file("packing", "packing-list.txt", "text/plain", 1_200);

const withFiles = (
  queueId: number,
  said: string,
  files: ReadonlyArray<ReturnType<typeof file>>,
  at: number,
): Unnumbered => ({
  type: "input",
  data: { queueId, receivedAt: at, content: [...(said === "" ? [] : text(said)), ...files] },
  createdAt: at,
});

const sentFiles = [
  ...history,
  withFiles(
    20,
    "Which of these has the better view from the room? The quote is for the lakeside one.",
    [dusk, larches, quote],
    today + (8 * 60 + 9) * minute,
  ),
  responded(
    text(
      "The first, looking across the lake to Asama. The quote is ¥38,000 a night with breakfast, and the room faces the lake, so that's the view you'd get.",
    ),
    today + (8 * 60 + 9) * minute + 6000,
  ),
  finished("done", today + (8 * 60 + 9) * minute + 6100),
  withFiles(21, "", [packing], today + (8 * 60 + 12) * minute),
  responded(
    text(
      "Got the packing list. It has no warm layers yet, and Karuizawa is near freezing at night in December.",
    ),
    today + (8 * 60 + 12) * minute + 4000,
  ),
  finished("done", today + (8 * 60 + 12) * minute + 4100),
];

type Attached = Model["attached"][number];
const attaching = (
  key: string,
  from: ReturnType<typeof file>,
  changes: Partial<Attached> = {},
): Attached => ({
  key,
  name: from.name,
  mediaType: from.mediaType,
  size: from.size,
  preview: from.mediaType.startsWith("image/") ? `/files/${from.hash}` : null,
  progress: null,
  hash: from.hash,
  failure: null,
  ...changes,
});
const video = file("video", "onsen-walk.mov", "video/quicktime", 1_400_000_000);

const showing = (
  events: ReadonlyArray<Unnumbered>,
  connected = true,
  model = true,
  asks: ReadonlyArray<{ toolCallId: string; capability: "search" }> = [],
) =>
  ReadMain.toLayer(() =>
    Stream.make({
      events: log(events),
      waiting: [],
      asks,
      connections: { model: { connected: model }, search: { connected: false } },
      connected,
    }),
  );

type Model = typeof ConversationPage.model.Type;
const model = (changes: Partial<Model>): Model => ({
  open: [],
  draft: "",
  notice: null,
  sent: [],
  count: 0,
  attached: [],
  attachedCount: 0,
  dropping: false,
  atLatest: true,
  waited: null,
  stopping: false,
  provider: null,
  signingIn: null,
  claude: null,
  keying: null,
  welcome: null,
  reconnecting: false,
  searchKey: { key: "", connecting: false, failure: null },
  declining: false,
  connected: null,
  ...changes,
});

const searchKey = (changes: Partial<Model["searchKey"]>): Model["searchKey"] => ({
  key: "",
  connecting: false,
  failure: null,
  ...changes,
});

const link = "https://auth.openai.com/api/accounts/authorize?client_id=dynamic_agent_client";
const pasted = "http://127.0.0.1:1455/auth/callback?code=ac_5Kx2&state=Zq81";
const keying = (changes: Partial<NonNullable<Model["keying"]>>): Model["keying"] => ({
  key: "",
  connecting: false,
  failed: false,
  ...changes,
});

const signingIn = (changes: Partial<NonNullable<Model["signingIn"]>>): Model["signingIn"] => ({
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
  "needs-model": { props, layer: showing([], true, false) },
  // Picked a provider: OpenAI's plan, or its key under it. Anthropic's key, straight away.
  openai: { props, model: model({ provider: "openai" }), layer: showing([], true, false) },
  "anthropic-key": {
    props,
    model: model({ provider: "anthropic", keying: keying({}) }),
    layer: showing([], true, false),
  },
  "claude-checking": {
    props,
    model: model({ provider: "anthropic", claude: { state: "checking", plan: null } }),
    layer: showing([], true, false),
  },
  "claude-downloading-starting": {
    props,
    model: model({ provider: "anthropic", claude: { state: "downloading", plan: null } }),
    layer: showing([], true, false),
  },
  "claude-downloading": {
    props,
    model: model({
      provider: "anthropic",
      claude: {
        state: "downloading",
        plan: null,
        download: { received: 58_000_000, total: 141_000_000 },
      },
    }),
    layer: showing([], true, false),
  },
  "claude-download-failed": {
    props,
    model: model({ provider: "anthropic", claude: { state: "download-failed", plan: null } }),
    layer: showing([], true, false),
  },
  "claude-signed-out": {
    props,
    model: model({ provider: "anthropic", claude: { state: "signed-out", plan: null } }),
    layer: showing([], true, false),
  },
  "claude-signed-in": {
    props,
    model: model({ provider: "anthropic", claude: { state: "signed-in", plan: "Claude Max" } }),
    layer: showing([], true, false),
  },
  "claude-no-sign-in": {
    props,
    model: model({ provider: "anthropic", claude: { state: "no-sign-in", plan: null } }),
    layer: showing([], true, false),
  },
  "claude-unavailable": {
    props,
    model: model({ provider: "anthropic", claude: { state: "unavailable", plan: null } }),
    layer: showing([], true, false),
  },
  "anthropic-key-typed": {
    props,
    model: model({ provider: "anthropic", keying: keying({ key: "sk-ant-api03-Hd8" }) }),
    layer: showing([], true, false),
  },
  "signing-in-link-coming": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ url: null }) }),
    layer: showing([], true, false),
  },
  "signing-in": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({}) }),
    layer: showing([], true, false),
  },
  "signing-in-pasted": {
    props: { ...props, enterSends: false },
    model: model({ provider: "openai", signingIn: signingIn({ answer: pasted }) }),
    layer: showing([], true, false),
  },
  "signing-in-finishing": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ answer: pasted, finishing: true }) }),
    layer: showing([], true, false),
  },
  "signing-in-failed": {
    props,
    model: model({ provider: "openai", signingIn: signingIn({ url: link, failed: true }) }),
    layer: showing([], true, false),
  },
  keying: {
    props,
    model: model({ provider: "openai", keying: keying({}) }),
    layer: showing([], true, false),
  },
  "keying-typed": {
    props,
    model: model({ provider: "openai", keying: keying({ key: "sk-proj-4fJ2" }) }),
    layer: showing([], true, false),
  },
  "keying-connecting": {
    props,
    model: model({ provider: "openai", keying: keying({ key: "sk-proj-4fJ2", connecting: true }) }),
    layer: showing([], true, false),
  },
  "keying-failed": {
    props,
    model: model({ provider: "openai", keying: keying({ key: "sk-proj-4fJ2", failed: true }) }),
    layer: showing([], true, false),
  },
  // Just connected: the card says so a moment, before it goes and the greeting comes.
  "connected-plan": {
    props,
    model: model({
      provider: "openai",
      signingIn: signingIn({ answer: pasted, finishing: true }),
      welcome: "connected",
    }),
    layer: showing([]),
  },
  "connected-key": {
    props,
    model: model({
      provider: "anthropic",
      keying: keying({ key: "sk-ant-api03-Hd8", connecting: true }),
      welcome: "connected",
    }),
    layer: showing([]),
  },
  conversation: { props, layer: showing(history) },
  waiting: { props, layer: showing(waiting) },
  working: { props, layer: showing(working) },
  failed: { props, layer: showing(failed) },
  "long-lines": { props, layer: showing(longLines) },
  // Opened, each line runs on in full; the running one has nothing under it yet.
  "long-lines-open": {
    props,
    model: model({ open: ["tool-call-long-search", "tool-call-long-sizing"] }),
    layer: showing(longLines),
  },
  stopped: { props, layer: showing(stopped) },
  // A search that needs web search connected first, with its card under it.
  "search-ask": { props, layer: showing(askingToSearch, true, true, searchAsks) },
  "search-ask-connecting": {
    props,
    model: model({ searchKey: searchKey({ key: "pk_live_8f2c", connecting: true }) }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-ask-refused": {
    props,
    model: model({ searchKey: searchKey({ key: "pk_live_8f2c", failure: "refused" }) }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-ask-unavailable": {
    props,
    model: model({ searchKey: searchKey({ key: "pk_live_8f2c", failure: "unavailable" }) }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-ask-failed": {
    props,
    model: model({ searchKey: searchKey({ key: "pk_live_8f2c", failure: "failed" }) }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-ask-typed": {
    props,
    model: model({ searchKey: searchKey({ key: "pk_live_8f2c" }) }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-ask-declining": {
    props,
    model: model({ declining: true }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-ask-decline-failed": {
    props,
    model: model({ searchKey: searchKey({ failure: "failed" }) }),
    layer: showing(askingToSearch, true, true, searchAsks),
  },
  "search-declined": { props, layer: showing(declinedSearch) },
  "search-messaged-while-asking": { props, layer: showing(messagedWhileAsking) },
  "search-stopped-while-asking": { props, layer: showing(stoppedWhileAsking) },
  // Connected from the card: it's a line now, and the search ran.
  "search-connected": {
    props,
    model: model({
      connected: { key: "ask-call-search", toolCallId: "call-search", capability: "search" },
    }),
    layer: showing(searched),
  },
  // Why a turn failed, from the last model call's error.
  "failed-plan-limit": { props, layer: showing(failedWith(limit(today + 15 * hours))) },
  "failed-plan-limit-weekly": {
    props,
    layer: showing(failedWith(limit(today + (3 * 24 + 9) * hours))),
  },
  "failed-plan-limit-no-reset": {
    props,
    layer: showing(
      failedWith({
        message: "Credit balance is too low",
        retryable: false,
        reason: "QuotaExhaustedError",
      }),
    ),
  },
  "failed-plan-signed-out": {
    props,
    layer: showing(
      failedWith({
        message: "Claude Code here isn't signed in to the Claude plan any more.",
        retryable: false,
        reason: "AuthenticationError",
      }),
    ),
  },
  "failed-plan-signing-in-again": {
    props,
    model: model({
      reconnecting: true,
      provider: "anthropic",
      claude: { state: "signed-out", plan: null },
    }),
    layer: showing(
      failedWith({
        message: "Claude Code here isn't signed in to the Claude plan any more.",
        retryable: false,
        reason: "AuthenticationError",
      }),
    ),
  },
  "failed-key-refused": {
    props,
    layer: showing(
      failedWith(
        {
          message: "InvalidKey: Verify your API key is correct",
          retryable: false,
          reason: "AuthenticationError",
        },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "failed-connecting-again": {
    props,
    model: model({ reconnecting: true }),
    layer: showing(
      failedWith(
        {
          message: "InvalidKey: Verify your API key is correct",
          retryable: false,
          reason: "AuthenticationError",
        },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "failed-out-of-credit": {
    props,
    layer: showing(
      failedWith(
        { message: "Quota exhausted.", retryable: false, reason: "QuotaExhaustedError" },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "failed-busy": {
    props,
    layer: showing(
      failedWith(
        {
          message: "Rate limit exceeded",
          retryable: true,
          reason: "RateLimitError",
          resetAt: props.now + 20 * minute,
        },
        "anthropic-messages",
      ),
    ),
  },
  "failed-provider-error": {
    props,
    layer: showing(
      failedWith(
        {
          message: "Internal provider error: Overloaded",
          retryable: true,
          reason: "InternalProviderError",
        },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "failed-unreachable": {
    props,
    layer: showing(
      failedWith(
        {
          message: "TransportError: A network error occurred.",
          retryable: true,
          reason: "NetworkError",
        },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "failed-timeout": {
    props,
    layer: showing(
      failedWith({
        message: "No reply within 10 minutes.",
        retryable: true,
        reason: "TimeoutError",
      }),
    ),
  },
  "failed-filtered": {
    props,
    layer: showing(
      failedWith(
        {
          message: "Stopped by the provider's content filter.",
          retryable: false,
          reason: "ContentPolicyError",
        },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "failed-other": {
    props,
    layer: showing(
      failedWith(
        {
          message:
            "Invalid request. The model `gpt-6.2-sol` does not exist or you do not have access to it.",
          retryable: false,
          reason: "InvalidRequestError",
        },
        "openai-responses",
        "openai",
      ),
    ),
  },
  "working-writing": {
    props,
    model: model({ draft: "Also look at the ryokan" }),
    layer: showing(working),
  },
  offline: { props, layer: showing(history, false) },
  thought: { props, layer: showing(thought) },
  "thought-open": {
    props,
    model: model({ open: [`thought-${history.length + 2}-0`] }),
    layer: showing(thought),
  },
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
        {
          key: "sent-1",
          text: "What's still missing from the notes?",
          files: [],
          queueId: null,
          time: null,
        },
      ],
      count: 1,
    }),
    layer: showing(history),
  },
  "just-sent": {
    props,
    model: model({
      sent: [
        {
          key: "sent-1",
          text: lastSaid,
          files: [],
          queueId: 3,
          time: today + (8 * 60 + 4) * minute,
        },
      ],
      count: 1,
    }),
    layer: showing(history),
  },
  "scrolled-up": { props, model: model({ atLatest: false }), layer: showing(history) },
  // Files sent: pictures to open, other files to download, and a message that's only a file.
  "sent-files": { props, layer: showing(sentFiles) },
  // Attached while writing: one picture up, one on its way, and a PDF nearly there.
  attaching: {
    props,
    model: model({
      draft: "Which of these has the better view from the room?",
      attached: [
        attaching("file-1", dusk),
        attaching("file-2", larches, { progress: 0.35, hash: null }),
        attaching("file-3", quote, { progress: 0.8, hash: null }),
      ],
    }),
    layer: showing(history),
  },
  attached: {
    props,
    model: model({
      draft: "Which of these has the better view from the room?",
      attached: [
        attaching("file-1", dusk),
        attaching("file-2", larches),
        attaching("file-3", quote),
        attaching("file-4", packing),
      ],
    }),
    layer: showing(history),
  },
  // Nothing written: the files are the message.
  "attached-only": {
    props,
    model: model({ attached: [attaching("file-1", packing)] }),
    layer: showing(history),
  },
  "attach-failed": {
    props,
    model: model({
      draft: "Here's the walk to the onsen",
      attached: [
        attaching("file-1", dusk),
        attaching("file-2", video, { hash: null, failure: "Too large: at most 1 GB" }),
      ],
    }),
    layer: showing(history),
  },
  dropping: {
    props,
    model: model({ draft: "Which of these", dropping: true }),
    layer: showing(history),
  },
});
