import { Case } from "@effect/ui/testing";
import { Duration, Effect, Layer, Schedule, Stream, type Schema } from "effect";

import type { Ask, Connection, Waiting } from "@lumkin/api";
import type { NewSignIn } from "@lumkin/api/login.ts";
import type { ReleaseNotice } from "@lumkin/api/releases.ts";
import type { Connected, ModelProvider, TranscriptionProblem } from "@lumkin/api/providers.ts";
import { type ThreadEvent as ThreadEventSchema } from "@lumkin/api/events.ts";
import type { Content, Dimensions, StoredFile } from "@lumkin/api/content.ts";
import { statuses } from "#workbench/statuses.ts";
import type { Held } from "#domain/held.ts";
import { ReadOutput } from "#queries/read-output.ts";
import { ReadThread } from "#queries/read-thread.ts";
import { uuid } from "#workbench/uuid.ts";
import { ThreadView } from "./thread-view.ts";

type ThreadEvent = typeof ThreadEventSchema.Type;
type Unnumbered = ThreadEvent extends infer E
  ? E extends Extract<ThreadEvent, { type: "tool-finished" }>
    ? Omit<E, "id" | "seq" | "threadId" | "data"> & {
        readonly data: E["data"] & { readonly content: Content };
      }
    : E extends ThreadEvent
      ? Omit<E, "id" | "seq" | "threadId">
      : never
  : never;
type Part = Extract<ThreadEvent, { type: "model-responded" }>["data"]["content"][number];
type Tool = readonly [name: string, args: Schema.Json, output: string];

const timeZone = "Asia/Tokyo";
const minute = 60_000;
const today = Date.UTC(2026, 10, 30, 15);
const props = {
  thread: "main" as const,
  on: null,
  open: null,
  showing: null,
  now: today + (8 * 60 + 15) * minute,
  timeZone,
  enterSends: true,
  origin: "https://lumkin.example",
};

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const text = (text: string) => [{ type: "text" as const, text }];

const log = (events: ReadonlyArray<Unnumbered>): Array<ThreadEvent> =>
  events.map((event, index) => ({
    ...event,
    id: uuid(index + 1),
    seq: index + 1,
    threadId: uuid(1),
  }));

const outputs = (events: ReadonlyArray<Unnumbered>) =>
  ReadOutput.toLayer(({ eventId }) => {
    const event = events.find((_, index) => uuid(index + 1) === eventId);

    return event?.type === "tool-finished"
      ? Effect.succeed({ content: event.data.content })
      : Effect.fail({ _tag: "Unavailable" });
  });

const input = (queueId: number, said: string, at: number): Unnumbered => ({
  type: "input",
  data: { queueId: uuid(queueId), authorId: uuid(1), receivedAt: at, content: text(said) },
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

const started = (id: string, at: number): Unnumbered => ({
  type: "tool-started",
  data: { toolCallId: id },
  createdAt: at,
});

const finished = (reason: "done" | "failed" | "stopped", at: number): Unnumbered => ({
  type: "turn-finished",
  data: { reason },
  createdAt: at,
});

let queueId = 0;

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
      started(callId(index), at + 2100),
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
    [["workspace__write", { path: "notes/karuizawa.md", content: note }, "Wrote 64 bytes."]],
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
      ["workspace__read", { path: "notes/karuizawa.md" }, note],
      ["workspace__write", { path: "notes/karuizawa.md", content: "…" }, "Wrote 151 bytes."],
    ],
    "Added under **Getting there**:\n\n- Hakutaka 555, Tokyo 9:04, arriving Karuizawa 10:06\n- Book seats a week ahead, by 5 December\n\nThe other two headings are still empty.",
  ),
];

const lastSaid =
  "Add to the notes: Hakutaka 555 leaves Tokyo at 9:04 and gets in at 10:06. Book seats a week ahead.";
const asked = today + (8 * 60 + 14) * minute;
const reading: Tool = ["workspace__read", { path: "notes/karuizawa.md" }, ""];

const toPack = [
  "Coats",
  "Gloves",
  "Scarves",
  "Boots",
  "Umbrella",
  "Nappies",
  "Wipes",
  "Pram cover",
  "Bottle",
  "Snacks",
  "Picture books",
  "Phone charger",
  "Camera",
  "Swimwear",
  "Towels",
  "Thermos",
].join("\n");

const innEmail = `Can you pull the dates and the total out of this?

From: Tombo-no-yu
Subject: Your stay in Karuizawa

Thank you for choosing Tombo-no-yu. We're happy to confirm your booking.

Arrival: Friday 18 December, from 15:00
Departure: Sunday 20 December, by 11:00
Room: Family room on the ground floor, garden side
Guests: 3 adults and 1 child

Dinner is served between 17:30 and 19:30. Please tell us by Wednesday which sitting you'd like, and about any allergies. You mentioned nuts, and the kitchen has noted it for breakfast and dinner on both days.

The road by the lake closes at noon while the bridge is repaired. If you arrive after that, please come by the north gate. There is space for a pram beside the front desk, and it stays dry.

Room, two nights: ¥88,000
Dinner, two evenings: ¥36,000
Bath tax: ¥900
Total: ¥124,900, to pay when you leave

You can change or cancel without a fee until Monday 14 December. After that, we charge half of the room.

We look forward to seeing you.`;
const pastedEmail = [
  ...history,
  ...exchange(
    today + (8 * 60 + 7) * minute,
    `Add these to the packing list:\n${toPack}`,
    [],
    "Added all sixteen.",
  ),
  ...exchange(
    today + (8 * 60 + 9) * minute,
    innEmail,
    [],
    "Friday 18 to Sunday 20 December, two nights. The total is **¥124,900**, and you pay when you leave.",
  ),
];

const waiting = [...history, input(99, "What's still missing from the notes?", asked)];

const working = [
  ...history,
  input(99, "What's still missing from the notes?", asked),
  responded([call("call-working", reading)], asked + 1500),
  started("call-working", asked + 1600),
];

const searchingLong: Tool = [
  "web__search",
  {
    objective:
      "Find today's current weather and forecast for San Francisco, California, including rain timing",
    queries: ["sf weather today", "san francisco forecast"],
  },
  "[1] San Francisco, CA 7-Day Forecast\nhttps://forecast.weather.gov/MapClick.php?lat=37.7749&lon=-122.4194\nRain likely before 11am, then a chance of showers. High near 59.",
];
const sizing: Tool = [
  "workspace__shell",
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
  started("call-long-search", asked + 1600),
  {
    type: "tool-finished",
    data: { toolCallId: "call-long-search", content: text(searchingLong[2]), isError: false },
    createdAt: asked + 4000,
  } satisfies Unnumbered,
  responded([call("call-long-sizing", sizing)], asked + 6000),
  started("call-long-sizing", asked + 6100),
];

const failed = [
  ...history,
  input(99, "Read me the trip notes", asked),
  finished("failed", asked + 14_000),
];

type Error = NonNullable<Extract<Unnumbered, { type: "model-responded" }>["data"]["error"]>;

const failedWith = (error: Error, provider: typeof ModelProvider.Type = "claude_plan") => [
  ...history,
  input(99, "Read me the trip notes", asked),
  {
    type: "model-responded",
    data: {
      api: "api",
      provider: "provider",
      model: "m",
      content: [],
      usage,
      stopReason: "error",
      error: { ...error, provider },
    },
    createdAt: asked + 9000,
  } satisfies Unnumbered,
  finished("failed", asked + 9000),
];

const hours = 60 * minute;
const limit = (resetAt: number): Error => ({
  message: "You've hit your 5-hour limit · resets 3pm (Asia/Tokyo)",
  reason: "QuotaExhaustedError",
  resetAt,
});

const running: Tool = ["workspace__shell", { command: "du -sh ~/Pictures" }, ""];

const stopped = [
  ...history,
  input(99, "How much space do my photos take?", asked),
  responded([call("call-stopped", running)], asked + 1500),
  started("call-stopped", asked + 1600),
  {
    type: "tool-finished",
    data: { toolCallId: "call-stopped", content: text("Stopped."), isError: true, stopped: true },
    createdAt: asked + 9000,
  },
  finished("stopped", asked + 9000),
] satisfies Array<Unnumbered>;

const watching: Tool = ["workspace__watch", { path: "recipe.mp4" }, ""];

const answeredMeanwhile = [
  ...history,
  input(99, "Write down the recipe in this video", asked),
  responded([call("call-watching", watching)], asked + 1500),
  started("call-watching", asked + 1600),
  input(100, "What time is my dentist on Friday?", asked + 9000),
  responded(text("10:30, with Dr Lin."), asked + 13000),
] satisfies Array<Unnumbered>;

const askedMeanwhile = answeredMeanwhile.slice(0, -1);
const watchedMeanwhile = [
  ...answeredMeanwhile,
  {
    type: "tool-finished",
    data: { toolCallId: "call-watching", content: text(watching[2]), isError: false },
    createdAt: asked + 60_000,
  } satisfies Unnumbered,
];
const answeredBoth = [
  ...watchedMeanwhile,
  responded(
    text("Here's the recipe: 200g spaghetti, 100g guanciale, 2 eggs and 50g pecorino."),
    asked + 66_000,
  ),
  finished("done", asked + 66_100),
];

const searching: Tool = [
  "web__search",
  {
    objective: "Find what's on at Kyoto Concert Hall this weekend",
    queries: ["Kyoto Concert Hall this weekend"],
  },
  "[1] Kyoto Concert Hall: Concerts this week\nhttps://www.kyoto-ongakudo.jp/",
];
const concerts = "Kyoto Concert Hall";

const askedWith = (id: string, at: number): Unnumbered => ({
  type: "tool-finished",
  data: { toolCallId: id, content: text("Showed the owner a card."), isError: false, asked: true },
  createdAt: at,
});

const askingToSearch = [
  ...history,
  input(99, "What's on at Kyoto Concert Hall this weekend?", asked),
  responded([call("call-search", searching)], asked + 1500),
  started("call-search", asked + 1600),
  askedWith("call-search", asked + 1700),
  responded(
    text(
      "I've used up the free web searches for now, so I couldn't check this weekend's concerts. Ask me again in about an hour, or set up more searches.",
    ),
    asked + 3000,
  ),
  finished("done", asked + 3100),
];
const searchAsks = [{ id: uuid(7), toolCallId: "call-search", kind: "search" as const }];

const searched = [
  ...askingToSearch,
  {
    type: "answered",
    data: { toolCallId: "call-search", answer: "connected", connected: { kind: "search" } },
    createdAt: asked + 30_000,
  } satisfies Unnumbered,
  responded([call("call-searched", searching)], asked + 31_000),
  started("call-searched", asked + 31_100),
  {
    type: "tool-finished",
    data: { toolCallId: "call-searched", content: text(searching[2]), isError: false },
    createdAt: asked + 32_000,
  } satisfies Unnumbered,
  responded(
    text(
      `On Saturday the Kyoto Symphony plays Sibelius at 2pm in the main hall. Sunday has a chamber recital in Ensemble Hall Murata at 3pm. Both are listed on ${concerts}'s site.`,
    ),
    asked + 34_000,
  ),
  finished("done", asked + 34_100),
];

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
  started("call-search", asked + 1600),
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

const declinedSearch = [
  ...askingToSearch,
  {
    type: "answered",
    data: { toolCallId: "call-search", answer: "declined" },
    createdAt: asked + 20_000,
  } satisfies Unnumbered,
  finished("done", asked + 20_000),
];

const messagedWhileAsking = [
  ...askingToSearch,
  input(100, "Actually, never mind. What's left to pack?", asked + 15_000),
  responded(
    text("Nothing is in the notes about packing yet. Want me to start a list?"),
    asked + 18_000,
  ),
  finished("done", asked + 18_100),
];

const toolDone = (id: string, output: string, at: number, isError = false): Unnumbered => ({
  type: "tool-finished",
  data: { toolCallId: id, content: text(output), isError },
  createdAt: at,
});

const declined = (id: string, at: number): Unnumbered => ({
  type: "answered",
  data: { toolCallId: id, answer: "declined" },
  createdAt: at,
});

const connectedTo = (id: string, connected: typeof Connected.Type, at: number): Unnumbered => ({
  type: "answered",
  data: { toolCallId: id, answer: "connected", connected },
  createdAt: at,
});

const connectGoogle = (output: string): Tool => [
  "settings__connect",
  { service: "google" },
  output,
];

const accountant: Tool = [
  "codemode",
  {
    code: 'const { threads } = await email.search({ from: "accountant", after: "2026-12-14" });\nreturn threads.map(({ subject, date }) => `${subject} (${date})`);',
  },
  '[Returned]\n[\n  "Year-end paperwork (Mon)",\n  "Invoice 2026-118 (Wed)"\n]',
];

const askingForGmail = [
  ...history,
  input(99, "Anything from my accountant this week?", asked),
  responded([call("call-connect", connectGoogle(""))], asked + 1500),
  started("call-connect", asked + 1600),
  askedWith("call-connect", asked + 1700),
  responded(text("I need your Google account to look in your mail."), asked + 3000),
  finished("done", asked + 3100),
];
const gmailAsks = [{ id: uuid(7), toolCallId: "call-connect", kind: "google" as const }];

const newsAndMail: Tool = [
  "web__search",
  { objective: "Find today's top news", queries: ["top news today"] },
  "",
];
const askingForTwo = [
  ...history,
  input(99, "Give me the latest news, and tell me what's up in my email today.", asked),
  responded(
    [call("call-news", newsAndMail), call("call-connect", connectGoogle(""))],
    asked + 1500,
  ),
  started("call-news", asked + 1600),
  started("call-connect", asked + 1600),
  askedWith("call-news", asked + 1700),
  askedWith("call-connect", asked + 1700),
  responded(
    text(
      "I need two things for that: more web searches for the news, and your Google account for your email. I'll answer as soon as either is set up.",
    ),
    asked + 3000,
  ),
  finished("done", asked + 3100),
];
const twoAsks = [
  { id: uuid(7), toolCallId: "call-news", kind: "search" as const },
  { id: uuid(7), toolCallId: "call-connect", kind: "google" as const },
];

const lookedInGmail = [
  ...askingForGmail,
  connectedTo("call-connect", { kind: "google", account: "you@gmail.com" }, asked + 90_000),
  responded([call("call-accountant", accountant)], asked + 92_000),
  started("call-accountant", asked + 92_100),
  toolDone("call-accountant", accountant[2], asked + 93_000),
  responded(
    text(
      "Two emails from Mariko Sato this week: on Monday she asked for your year-end paperwork by 15 December, and on Wednesday she sent invoice 2026-118 for ¥55,000.",
    ),
    asked + 96_000,
  ),
  finished("done", asked + 96_100),
];

const declinedGmail = [
  ...askingForGmail,
  declined("call-connect", asked + 20_000),
  finished("done", asked + 20_000),
];

const addingAccount = [
  ...lookedInGmail,
  input(100, "Add my work Google account too", asked + 120_000),
  responded([call("call-add", connectGoogle(""))], asked + 121_500),
  started("call-add", asked + 121_600),
  askedWith("call-add", asked + 121_700),
  responded(text("Sign in with your work account, and I'll look in both."), asked + 123_000),
  finished("done", asked + 123_100),
];
const addAsks = [{ id: uuid(7), toolCallId: "call-add", kind: "google" as const }];

const askingToDraft = [
  ...lookedInGmail,
  input(100, "Tell Mariko the paperwork comes on Friday", asked + 120_000),
  responded(
    [
      call("call-permission", [
        "settings__request_permission",
        { service: "google", permission: "write_drafts" },
        "",
      ]),
    ],
    asked + 121_500,
  ),
  started("call-permission", asked + 121_600),
  askedWith("call-permission", asked + 121_700),
  responded(
    text("I can put that in your Gmail as a draft, once you allow it. Then you send it."),
    asked + 123_000,
  ),
  finished("done", asked + 123_100),
];
const draftAsks = [
  {
    id: uuid(7),
    toolCallId: "call-permission",
    kind: "permission" as const,
    service: "google" as const,
    account: "you@gmail.com",
    permission: "write_drafts" as const,
  },
];

const drafted = [
  ...askingToDraft,
  connectedTo(
    "call-permission",
    {
      kind: "permission",
      service: "google",
      account: "you@gmail.com",
      permission: "write_drafts",
    },
    asked + 150_000,
  ),
  responded(text("The draft is in your Gmail: “The paperwork comes on Friday.”"), asked + 152_000),
  finished("done", asked + 152_100),
];

const addedAccount = [
  ...addingAccount,
  connectedTo("call-add", { kind: "google", account: "you@work.com" }, asked + 150_000),
  responded(text("Done. I can look in both now: you@gmail.com and you@work.com."), asked + 152_000),
  finished("done", asked + 152_100),
];

const connectTelegram = (output: string): Tool => [
  "settings__connect",
  { service: "telegram" },
  output,
];

const askingForTelegram = [
  ...history,
  input(99, "Can I message you on Telegram?", asked),
  responded([call("call-telegram", connectTelegram(""))], asked + 1500),
  started("call-telegram", asked + 1600),
  askedWith("call-telegram", asked + 1700),
  responded(text("Yes. Set up your bot, and you can message me there."), asked + 3000),
  finished("done", asked + 3100),
];
const telegramAsks = [{ id: uuid(7), toolCallId: "call-telegram", kind: "telegram" as const }];

const connectedTelegram = [
  ...askingForTelegram,
  connectedTo("call-telegram", { kind: "telegram", account: "lumkin_home_bot" }, asked + 60_000),
  responded(
    text(
      "Your bot [@lumkin_home_bot](https://t.me/lumkin_home_bot) is connected. Messages to it don't reach me yet.",
    ),
    asked + 62_000,
  ),
  finished("done", asked + 62_100),
];

const inns: Tool = [
  "web__search",
  {
    objective: "Find quiet ryokan in Karuizawa with rooms free 12 to 14 December",
    queries: ["Karuizawa ryokan December"],
  },
  "[1] Hoshino Onsen Tombo-no-yu\nhttps://www.hoshino-area.jp/\n[2] Shiotsubo Onsen Hotel\nhttps://www.shiotsubo.com/\n[3] Karuizawa Prince\nhttps://www.princehotels.com/karuizawa/",
];
const page = (url: string, output: string): Tool => ["web__fetch", { url }, output];
const pages = [
  page("https://www.hoshino-area.jp/", "Rooms free 12–14 Dec. ¥48,000 a night, with breakfast."),
  page("https://www.shiotsubo.com/", "Rooms free 12–13 Dec only."),
  page("https://www.princehotels.com/karuizawa/", "Fetch failed: 503 Service Unavailable"),
];
const week: Tool = [
  "calendar__list_events",
  { from: "2026-12-12", to: "2026-12-14" },
  "Times are in Asia/Tokyo.\nDinner with Ken, Sat 2026-12-12T19:00 to 21:00",
];
const planned = asked;
const planning: Array<Unnumbered> = [
  input(99, "Find somewhere quiet to stay in Karuizawa for the trip, and check I'm free.", planned),
  responded(
    [
      thinking(
        "**Looking for a ryokan**\n\nThe trip is 12 to 14 December. A quiet ryokan with an onsen fits better than a resort hotel, so I'll search for those first.",
      ),
      call("call-inns", inns),
    ],
    planned + 1500,
  ),
  started("call-inns", planned + 1600),
  toolDone("call-inns", inns[2], planned + 4000),
  responded(
    pages.map((tool, index) => call(`call-page-${index}`, tool)),
    planned + 6000,
  ),
  ...pages.flatMap((tool, index) => [
    started(`call-page-${index}`, planned + 6100 + index * 1500),
    toolDone(`call-page-${index}`, tool[2], planned + 7500 + index * 1500, index === 2),
  ]),
  responded(
    [
      ...text(
        "Tombo-no-yu has rooms for both nights, and Shiotsubo only for the first. Let me check your calendar before suggesting one.",
      ),
      call("call-week", week),
    ],
    planned + 12_000,
  ),
  started("call-week", planned + 12_100),
  toolDone("call-week", week[2], planned + 13_000),
  responded(
    text(
      "**Hoshino Onsen Tombo-no-yu** has rooms free for both nights, 12 to 14 December, at ¥48,000 a night with breakfast. It's a quiet onsen ryokan a short bus ride from the station.\n\nYou're free apart from dinner with Ken on Saturday at 7pm, which is easy from there. Shall I add it to the notes?",
    ),
    planned + 16_000,
  ),
  finished("done", planned + 16_100),
];
const planningSteps = `steps-thought-${history.length + 2}-0`;
const planningRunning = [...history, ...planning.slice(0, 7)];
const planningDone = [...history, ...planning];

const growing = (events: ReadonlyArray<Unnumbered>, from: number, showSteps = true) =>
  Layer.mergeAll(
    ReadThread.toLayer(() =>
      Stream.range(from, events.length).pipe(
        Stream.map((end) => ({
          events: log(events.slice(0, end)),
          waiting: [],
          asks: [],
          held: [],
          parent: null,
          earlier: null,
          readUpTo: null,
          threads: [],
          connections: [
            {
              kind: "model" as const,
              provider: "chatgpt_plan" as const,
              refused: false,
            },
          ],
          showSteps,
          appearance: { name: null, colours: null, worn: null },
          connected: true,
          browser: null,
          newSignIns: [],
          release: null,
          updatedTo: null,
        })),
        Stream.schedule(Schedule.spaced(Duration.millis(1400))),
        Stream.forever,
      ),
    ),
    outputs(events),
    statuses(),
  );

const busy: Array<Unnumbered> = [
  input(99, "Tidy up the trip notes and save the train times as a file.", asked),
  responded(
    [
      call("call-busy-0", ["workspace__read", { path: "notes/karuizawa.md" }, note]),
      call("call-busy-1", ["web__search", { objective: "Hakutaka 555 timetable" }, "…"]),
      call("call-busy-2", ["workspace__shell", { command: "mkdir -p notes/trains" }, ""]),
    ],
    asked + 1500,
  ),
  toolDone("call-busy-0", note, asked + 2000),
  toolDone("call-busy-1", "…", asked + 3000),
  toolDone("call-busy-2", "", asked + 3500),
  responded(
    [
      call("call-busy-3", ["workspace__edit", { path: "notes/karuizawa.md" }, "Edited."]),
      call("call-busy-4", [
        "workspace__write",
        { path: "notes/trains/hakutaka.md" },
        "Wrote 88 bytes.",
      ]),
      call("call-busy-5", ["workspace__read", { path: "notes/trains/hakutaka.md" }, "…"]),
    ],
    asked + 5000,
  ),
  toolDone("call-busy-3", "Edited.", asked + 5500),
  toolDone("call-busy-4", "Wrote 88 bytes.", asked + 5600),
  toolDone("call-busy-5", "…", asked + 5700),
  responded(
    text("Tidied the notes, and the train times are in `notes/trains/hakutaka.md`."),
    asked + 8000,
  ),
  finished("done", asked + 8100),
];

const mused: Array<Unnumbered> = [
  input(99, "Is three nights too long for Karuizawa in winter?", asked),
  responded(
    [
      thinking(
        "**Weighing the length**\n\nIn December most walks are open but the lake is quiet. Two nights covers the town, the onsen and Kumoba Pond; a third suits a slower trip.",
      ),
      ...text(
        "Two nights is enough for the town, an onsen and Kumoba Pond. Three suits you if you'd rather go slowly.",
      ),
    ],
    asked + 4000,
  ),
  finished("done", asked + 4100),
];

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
  data: {
    queueId: uuid(queueId),
    authorId: uuid(1),
    receivedAt: at,
    content: [...(said === "" ? [] : text(said)), ...files],
  },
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

const list = file("list", "Karuizawa packing list.pdf", "application/pdf", 84_000);

const sending = (
  queueId: number,
  said: string,
  sent: ReadonlyArray<ReturnType<typeof file>>,
  reply: string,
  at: number,
): Array<Unnumbered> => {
  const id = `call-send-${queueId}`;

  return [
    input(queueId, said, at),
    responded(
      [call(id, ["thread__send_files", { files: sent.map(({ name }) => name) }, "Sent."])],
      at + 2000,
    ),
    started(id, at + 2100),
    {
      type: "tool-finished",
      data: { toolCallId: id, content: text("Sent."), isError: false, sent },
      createdAt: at + 2600,
    },
    responded(reply === "" ? [] : text(reply), at + 5000),
    finished("done", at + 5100),
  ];
};

const filesFromLumkin = [
  ...history,
  ...sending(
    22,
    "Can you make the packing list a PDF?",
    [list],
    "Here it is. I added a warm layer for the evenings.",
    today + (8 * 60 + 9) * minute,
  ),
  ...sending(
    23,
    "And send me the two photos and the quote again?",
    [dusk, larches, quote],
    "",
    today + (8 * 60 + 12) * minute,
  ),
];

const notDownloaded = [
  ...history,
  {
    type: "input",
    data: {
      queueId: uuid(20),
      authorId: uuid(1),
      receivedAt: today + (8 * 60 + 9) * minute,
      content: [
        ...text("Our trip, from the drone"),
        {
          type: "file" as const,
          mediaType: "video/quicktime",
          size: 312_000_000,
          name: "trip.mov",
          origin: { source: "telegram", ref: { chat: 42, message: 14, file: "film" } },
        },
      ],
    },
    createdAt: today + (8 * 60 + 9) * minute,
  } satisfies Unnumbered,
  responded(
    text(
      "trip.mov is too big for me to get from Telegram yet. Once you've set that up, I'll download it.",
    ),
    today + (8 * 60 + 9) * minute + 5000,
  ),
  finished("done", today + (8 * 60 + 9) * minute + 5100),
];

const recording = { type: "file" as const, mediaType: "audio/ogg" };
const audio = [
  ...history,
  {
    type: "input",
    data: {
      queueId: uuid(20),
      authorId: uuid(1),
      receivedAt: today + (8 * 60 + 9) * minute,
      content: [{ ...recording, hash: "voice", size: 28_455, seconds: 72 }],
    },
    createdAt: today + (8 * 60 + 9) * minute,
  } satisfies Unnumbered,
  responded(
    text("I can't transcribe audio yet. Could you type it for me?"),
    today + (8 * 60 + 9) * minute + 5000,
  ),
  finished("done", today + (8 * 60 + 9) * minute + 5100),
  {
    type: "input",
    data: {
      queueId: uuid(21),
      authorId: uuid(1),
      receivedAt: today + (8 * 60 + 12) * minute,
      content: [
        {
          ...recording,
          size: 11_000,
          seconds: 6,
          origin: { source: "telegram", ref: { chat: 42, message: 15, file: "voice" } },
        },
      ],
    },
    createdAt: today + (8 * 60 + 12) * minute,
  } satisfies Unnumbered,
  responded(
    text("That one didn't come through. Could you send it again?"),
    today + (8 * 60 + 12) * minute + 5000,
  ),
  finished("done", today + (8 * 60 + 12) * minute + 5100),
  {
    type: "input",
    data: {
      queueId: uuid(22),
      authorId: uuid(1),
      receivedAt: today + (8 * 60 + 15) * minute,
      content: [
        ...text("And the whole interview"),
        {
          type: "file" as const,
          mediaType: "audio/mpeg",
          hash: "interview",
          size: 6_291_456,
          name: "Interview with Ada, the first half.mp3",
          seconds: 1834,
        },
      ],
    },
    createdAt: today + (8 * 60 + 15) * minute,
  } satisfies Unnumbered,
];

const wide = { width: 480, height: 270 };
const tall = { width: 270, height: 480 };
const video = (
  minutes: number,
  hash: string,
  name?: string,
  seconds?: number,
  dimensions?: typeof Dimensions.Type,
) =>
  ({
    type: "input",
    data: {
      queueId: uuid(20 + minutes),
      authorId: uuid(1),
      receivedAt: today + (8 * 60 + minutes) * minute,
      content: [
        {
          type: "file" as const,
          mediaType: "video/mp4",
          hash,
          size: 8_812_345,
          ...(name === undefined ? {} : { name }),
          ...(seconds === undefined ? {} : { seconds }),
          ...(dimensions === undefined ? {} : { dimensions }),
        },
      ],
    },
    createdAt: today + (8 * 60 + minutes) * minute,
  }) satisfies Unnumbered;
const videos = [
  ...history,
  video(9, "walk", "onsen-walk.mp4", 5, wide),
  video(10, "steps", undefined, 5, tall),
  video(11, "unplayable", "old-camera.avi", 95),
];

const videosOfUnknownShape = [
  ...history,
  video(9, "walk", "onsen-walk.mp4", 5),
  video(10, "steps", undefined, 5),
];

const said = (
  minutes: number,
  seconds: number,
  transcript?: (typeof StoredFile.Type)["transcript"],
) =>
  ({
    type: "input",
    data: {
      queueId: uuid(30 + minutes),
      authorId: uuid(1),
      receivedAt: today + (8 * 60 + minutes) * minute,
      content: [
        {
          ...recording,
          hash: `said-${minutes}`,
          size: 11_000,
          seconds,
          recorded: true,
          ...(transcript === undefined ? {} : { transcript }),
        },
      ],
    },
    createdAt: today + (8 * 60 + minutes) * minute,
  }) satisfies Unnumbered;
const replied = (minutes: number, words: string) => [
  responded(text(words), today + (8 * 60 + minutes) * minute + 5000),
  finished("done", today + (8 * 60 + minutes) * minute + 5100),
];
const spoken = [
  ...history,
  said(9, 6, { text: "Can you move dinner on Thursday to seven?" }),
  ...replied(9, "Done. Dinner on Thursday is at 7 now."),
  said(12, 72, {
    text: "So for Saturday, I spoke to Mum and she says they can come from about four. Could you put that in the calendar, and maybe remind me on Friday to pick up the cake? Oh, and Dad can't do nuts, so if you're looking at recipes keep that in mind. I was thinking something simple, like the lemon chicken we did last time.",
  }),
  ...replied(12, "Saturday from 4 is in, and I'll remind you about the cake on Friday."),
  said(15, 14, { text: "" }),
  ...replied(15, "I couldn't hear anyone speaking in that one."),
  said(17, 9, { missing: "used-up", until: today + 32 * hours }),
  ...replied(17, "I can't listen to any more audio today. It works again at 8 in the morning."),
  said(18, 6, { missing: "unavailable" }),
  ...replied(18, "I couldn't listen to that just now. Could you type it?"),
];

const recordedVideo = (
  minutes: number,
  hash: string,
  transcript?: (typeof StoredFile.Type)["transcript"],
) => {
  const sent = video(minutes, hash, undefined, 5, hash === "steps" ? tall : wide);

  return {
    ...sent,
    data: {
      ...sent.data,
      content: sent.data.content.map((part) => ({
        ...part,
        recorded: true as const,
        ...(transcript === undefined ? {} : { transcript }),
      })),
    },
  };
};
const spokenVideos = [
  ...history,
  recordedVideo(9, "walk", {
    text: "Look at this view! Can you find us somewhere to eat nearby?",
  }),
  ...replied(9, "Kawakami-an is an 8 minute walk from there, and open until 9."),
  recordedVideo(12, "steps", {
    text: "So we're at the top now, and the path down on the other side looks closed. Could you check if there's another way back to the station, and what time the last bus goes? Mum's a bit tired so not too many stairs if you can help it.",
  }),
  ...replied(12, "The path by the river is open and flat. The last bus is at 17:40."),
  recordedVideo(15, "walk", { missing: "unavailable" }),
  ...replied(15, "I couldn't listen to that just now. Could you type it?"),
  recordedVideo(18, "unplayable", { text: "This one's from the old camera." }),
];

type Attached = Model["attached"][number];
const attaching = (
  key: string,
  from: ReturnType<typeof file>,
  upload: Attached["upload"] = { _tag: "Uploaded", hash: from.hash },
): Attached => ({
  key,
  name: from.name,
  mediaType: from.mediaType,
  size: from.size,
  upload,
});
const film = file("video", "onsen-walk.mov", "video/quicktime", 1_400_000_000);

const using = (provider: typeof ModelProvider.Type, refused = false) => ({
  kind: "model" as const,
  provider,
  refused,
});
const listening = (problem: typeof TranscriptionProblem.Type) => ({
  kind: "transcription" as const,
  provider: "cloudflare_workers_ai" as const,
  problem,
});
const refusedBot = {
  kind: "telegram" as const,
  account: "lumkin_home_bot",
  canReconnect: true,
  refused: true,
};

const beforeEvent = (
  event: { title: string; place?: string; from: number; minutes?: number; allDay?: boolean },
  said: string,
  at: number,
): Array<Unnumbered> => [
  {
    type: "sent",
    data: {
      automationId: uuid(4),
      event: {
        title: event.title,
        place: event.place ?? "",
        from: event.from,
        to: event.from + (event.minutes ?? 60) * minute,
        allDay: event.allDay ?? false,
      },
      content: said === "" ? [] : text(said),
    },
    createdAt: at,
  },
  finished("done", at),
];

const fromReminder = (said: string, at: number): Array<Unnumbered> => [
  { type: "sent", data: { automationId: uuid(3), content: text(said) }, createdAt: at },
  finished("done", at),
];

const fromAutomation = (name: string, said: string, at: number): Array<Unnumbered> => [
  {
    type: "sent",
    data: { automationId: uuid(1), name, runThreadId: uuid(9), content: text(said) },
    createdAt: at,
  },
  finished("done", at),
];

const makingNook = (at: number): Array<Unnumbered> => [
  input(99, "Can you make somewhere for our recipes? Most of them are in our chats.", at),
  responded([call("make", ["nook__make", { nook: "Recipes" }, ""])], at + 2000),
  started("make", at + 2100),
  {
    type: "tool-finished",
    data: { toolCallId: "make", content: text("Started."), isError: false, thread: uuid(21) },
    createdAt: at + 2600,
  },
  responded(text("On it. I'll tell you here when Recipes is ready."), at + 5000),
  finished("done", at + 5100),
];

const automated = [
  ...history,
  ...fromAutomation(
    "Bins reminder",
    "**Bins go out today.** It's recycling week, so the blue one too.",
    today + 8 * 60 * minute,
  ),
];

const runFailed = (
  name: string,
  error?: Error,
  provider: typeof ModelProvider.Type = "claude_plan",
) => [
  ...automated,
  {
    type: "run-failed",
    data: {
      automationId: uuid(2),
      name,
      runThreadId: uuid(10),
      ...(error === undefined ? {} : { error: { ...error, provider } }),
    },
    createdAt: today + 9 * hours,
  } satisfies Unnumbered,
  finished("done", today + 9 * hours),
];

const showing = (
  events: ReadonlyArray<Unnumbered>,
  connected = true,
  model = true,
  asks: ReadonlyArray<typeof Ask.Type> = [],
  showSteps = true,
  connections: ReadonlyArray<typeof Connection.Type> = model ? [using("chatgpt_plan")] : [],
  waiting: ReadonlyArray<typeof Waiting.Type> = [],
  newSignIns: ReadonlyArray<typeof NewSignIn.Type> = [],
  held: ReadonlyArray<Held> = [],
  release: typeof ReleaseNotice.Type | null = null,
  updatedTo: string | null = null,
  browser: { readonly address: string; readonly taken: boolean } | null = null,
) =>
  Layer.mergeAll(
    ReadThread.toLayer(() =>
      Stream.make({
        events: log(events),
        waiting,
        asks,
        held,
        parent: null,
        earlier: null,
        readUpTo: null,
        threads: [],
        connections,
        showSteps,
        appearance: { name: null, colours: null, worn: null },
        connected,
        browser,
        newSignIns,
        release,
        updatedTo,
      }),
    ),
    outputs(events),
    statuses(),
  );

const browsing = (
  events: ReadonlyArray<Unnumbered>,
  taken = false,
  asks: ReadonlyArray<typeof Ask.Type> = [],
) =>
  showing(events, true, true, asks, true, undefined, [], [], [], null, null, {
    address: "https://www.tablebook.example/nonna-rosa",
    taken,
  });

type Model = typeof ThreadView.model.Type;
const model = (changes: Partial<Model>): Model => ({
  open: [],
  draft: "",
  edited: null,
  notice: null,
  sent: [],
  count: 0,
  failed: null,
  attached: [],
  attachedCount: 0,
  dropping: false,
  atLatest: true,
  waited: null,
  stopping: false,
  welcome: null,
  reconnecting: null,
  reconnectingChannel: null,
  expandedAsk: null,
  drawer: null,
  visible: true,
  ruleFor: null,
  newAfter: null,
  marked: 0,
  back: false,
  ...changes,
});

const arrived = {
  id: uuid(70),
  device: { app: "chrome" as const, system: "windows" as const },
  signedInAt: props.now - 5 * minute,
};
const withNewSignIn = (asks: ReadonlyArray<typeof Ask.Type> = []) =>
  showing(history, true, true, asks, true, undefined, [], [arrived]);

const released = {
  version: "0.29.0",
  running: "0.28.0",
  news: [
    "Hold the microphone to talk",
    "Read an email and change it before it's sent",
    "Lumkin offers to take over what you do often",
  ],
  step: "ready",
} as const;
const withRelease = (
  release: typeof ReleaseNotice.Type | null,
  updatedTo: string | null = null,
  connected = true,
) => showing(history, connected, true, [], true, undefined, [], [], [], release, updatedTo);

const family = { kind: "bucket", name: "family-files", host: "4f1c09b2.example.com" } as const;
const filesInBucket = { _tag: "Kept", place: family } as const;
const filesMoved = {
  _tag: "Moved",
  place: family,
  old: { kind: "server" },
  files: 214,
  size: 3_410_000_000,
  lost: 0,
} as const;
const backingUp = {
  on: {
    name: "family-backup",
    host: "s3.example",
    safeUpTo: today + 14 * hours,
    trouble: null,
    damaged: false,
  },
  codeToSave: null,
} as const;
const filesDeleting = { _tag: "Deleting", place: family, old: { kind: "server" } } as const;

const emailAt = today + 9 * hours;
const service = (day: string): Held["action"] => ({
  kind: "email",
  account: "ana@example.com",
  to: ["hello@northgarage.example"],
  cc: [],
  bcc: [],
  subject: "Moving my car's service",
  text: `Hi,\n\nCould we move my car's service from Tuesday 5 January to ${day}? I can drop it off first thing.\n\nThanks,\nAna`,
  replyTo: null,
});
const letter = (id: number, action: Held["action"], state: Held["state"]): Held => ({
  id: uuid(id),
  toolCallId: `call-letter-${id}`,
  action,
  state,
  goesAt: null,
  question: null,
  answer: null,
  problem: null,
  link: null,
  replacedBy: state === "replaced" ? uuid(id + 1) : null,
  changedAt: emailAt,
});
const wroteLetter = (id: number, asked: string, said: string): ReadonlyArray<Unnumbered> => [
  input(id, asked, emailAt),
  responded([call(`call-letter-${id}`, ["email__compose", {}, ""])], emailAt),
  {
    type: "tool-finished",
    data: {
      toolCallId: `call-letter-${id}`,
      content: text("Showed it."),
      isError: false,
      held: uuid(id),
    },
    createdAt: emailAt,
  },
  responded(text(said), emailAt),
  finished("done", emailAt),
];
const letters = [
  ...history,
  ...wroteLetter(901, "Can you ask the garage to move my car to Thursday?", "How's this?"),
  ...wroteLetter(902, "Friday is better", "Moved it to Friday."),
];
const lettersAt = (state: Held["state"], at = 0) => [
  letter(901, service("Thursday 7 January"), "replaced"),
  { ...letter(902, service("Friday 8 January"), state), changedAt: emailAt + at },
];
const showingLetters = (state: Held["state"]) =>
  showing(letters, true, true, [], false, undefined, [], [], lettersAt(state));
const sendingLetter = ReadThread.toLayer(() =>
  Stream.fromIterable([
    ["waiting", 0],
    ["going", 1500],
    ["sending", 5000],
    ["done", 600],
  ] as const).pipe(
    Stream.mapEffect(([state, wait], index) =>
      Effect.as(Effect.sleep(wait), {
        events: log(letters),
        waiting: [],
        asks: [],
        held: lettersAt(state, index),
        parent: null,
        earlier: null,
        readUpTo: null,
        threads: [],
        connections: [using("chatgpt_plan")],
        showSteps: false,
        appearance: { name: null, colours: null, worn: null },
        connected: true,
        browser: null,
        newSignIns: [],
        release: null,
        updatedTo: null,
      }),
    ),
    Stream.concat(Stream.never),
  ),
);

export const ThreadViewCases = Case.make(ThreadView, {
  letter: { props, layer: showingLetters("waiting") },
  "letter-going": { props, layer: Layer.mergeAll(showingLetters("waiting"), sendingLetter) },
  "letter-sent": { props, layer: showingLetters("done") },
  release: { props, layer: withRelease(released) },
  "release-open": {
    props,
    model: model({ expandedAsk: "release" }),
    layer: withRelease(released),
  },
  "release-updating": { props, layer: withRelease({ ...released, step: "updating" }) },
  "release-away": { props, layer: withRelease({ ...released, step: "updating" }, null, false) },
  "release-updated": { props, layer: withRelease(null, "0.29.0") },
  "release-failed": {
    props,
    model: model({ expandedAsk: "release" }),
    layer: withRelease({ ...released, step: "failed" }),
  },
  "new-sign-in": { props, layer: withNewSignIn() },
  "new-sign-in-open": {
    props,
    model: model({ expandedAsk: `new-sign-in-${arrived.id}` }),
    layer: withNewSignIn(),
  },
  "new-sign-in-and-ask": {
    props,
    model: model({ expandedAsk: `new-sign-in-${arrived.id}` }),
    layer: withNewSignIn([{ id: uuid(7), toolCallId: "call-sign-ins", kind: "sign-ins" }]),
  },
  empty: { props, layer: showing([]) },
  "needs-model": { props, layer: showing([], true, false) },
  thread: { props, layer: showing(history) },
  "steps-live": { props, layer: growing([...history, ...planning], history.length + 1) },
  "steps-running": { props, layer: showing(planningRunning) },
  "steps-running-open": {
    props,
    model: model({ open: [planningSteps] }),
    layer: showing(planningRunning),
  },
  "steps-done": { props, layer: showing(planningDone) },
  "steps-done-open": {
    props,
    model: model({ open: [planningSteps] }),
    layer: showing(planningDone),
  },
  "steps-many": { props, layer: showing([...history, ...busy]) },
  "steps-hidden-live": {
    props,
    layer: growing([...history, ...planning], history.length + 1, false),
  },
  "steps-hidden-running": { props, layer: showing(planningRunning, true, true, [], false) },
  "steps-hidden-done": { props, layer: showing(planningDone, true, true, [], false) },
  "steps-thought-only": { props, layer: showing([...history, ...mused]) },
  waiting: { props, layer: showing(waiting) },
  working: { props, layer: showing(working) },
  browsing: { props, layer: browsing(working) },
  "page-open": { props, layer: browsing(history) },
  "page-taken": { props, layer: browsing(history, true) },
  "page-needs-you": {
    props,
    layer: browsing(history, false, [
      {
        id: uuid(71),
        toolCallId: "call-hand-over",
        kind: "hand-over",
        message: "To book Nonna Rosa for Friday at 7.",
        needs: "sign-in",
        site: "tablebook.example",
      },
    ]),
  },
  failed: { props, layer: showing(failed) },
  "from-automation": { props, layer: showing(automated) },
  "nook-making": {
    props,
    model: model({ open: [`steps-tool-make`, "tool-make"] }),
    layer: showing([...history, ...makingNook(today + 8 * hours)]),
  },
  "nook-ready": {
    props,
    layer: showing([
      ...history,
      responded(
        text(
          `[Recipes](https://lumkin.example.com/nooks/${uuid(20)}) is ready. I put in the 14 I found in our chats, and you can search them by what's in the fridge.`,
        ),
        today + 8 * hours,
      ),
      finished("done", today + 8 * hours),
    ]),
  },
  "run-failed": {
    props,
    layer: showing(runFailed("Morning summary", limit(today + 15 * hours))),
  },
  "run-failed-signed-out": {
    props,
    layer: showing(
      runFailed("Morning summary", {
        message: "",
        reason: "AuthenticationError",
      }),
    ),
  },
  "run-failed-unknown": { props, layer: showing(runFailed("Morning summary")) },
  "event-reminders": {
    props,
    layer: showing([
      ...history,
      ...beforeEvent(
        { title: "Dentist", place: "Ebisu", from: today + 11 * 60 * minute },
        "Bring your insurance card.",
        today + 10 * 60 * minute,
      ),
      ...beforeEvent(
        { title: "Design review", from: today + 11.5 * 60 * minute, minutes: 30 },
        "",
        today + 11 * 60 * minute,
      ),
      ...beforeEvent(
        {
          title: "Mum's birthday",
          from: today + 24 * 60 * minute,
          minutes: 24 * 60,
          allDay: true,
        },
        "",
        today + 12 * 60 * minute,
      ),
    ]),
  },
  reminder: {
    props,
    layer: showing([...history, ...fromReminder("Bins go out today.", today + 8 * 60 * minute)]),
  },
  "from-automation-long-name": {
    props,
    layer: showing([
      ...history,
      ...fromAutomation(
        "Cheap flights from Tokyo to Singapore over the new year holidays",
        "Down to ¥38,000.",
        today + 8 * 60 * minute,
      ),
    ]),
  },
  "from-automation-answered": {
    props,
    layer: showing([
      ...automated,
      ...exchange(
        today + 8 * 60 * minute + 5 * minute,
        "Done, thanks.",
        [],
        "Nice. Next one's on Monday.",
      ),
    ]),
  },
  "pasted-email": { props, layer: showing(pastedEmail) },
  "long-lines": { props, layer: showing(longLines) },
  "long-lines-open": {
    props,
    model: model({ open: ["tool-call-long-search", "tool-call-long-sizing"] }),
    layer: showing(longLines),
  },
  stopped: { props, layer: showing(stopped) },
  "asked-meanwhile": { props, layer: showing(askedMeanwhile) },
  "watched-meanwhile": { props, layer: showing(watchedMeanwhile) },
  "answered-both": { props, layer: showing(answeredBoth) },
  "answered-meanwhile": { props, layer: showing(answeredMeanwhile) },
  "search-ask": { props, layer: showing(askingToSearch, true, true, searchAsks) },
  "search-declined": { props, layer: showing(declinedSearch) },
  "search-messaged-while-asking": {
    props,
    layer: showing(messagedWhileAsking, true, true, searchAsks),
  },
  "model-disconnected": {
    props,
    layer: showing(history, true, true, [], true, [using("chatgpt_plan", true)]),
  },
  "model-disconnected-with-another": {
    props,
    layer: showing(history, true, true, [], true, [
      using("openai_api"),
      using("chatgpt_plan", true),
    ]),
  },
  "model-disconnected-with-others": {
    props,
    layer: showing(history, true, true, [], true, [
      using("openai_api"),
      using("claude_plan"),
      using("chatgpt_plan", true),
    ]),
  },
  "claude-signed-out": {
    props,
    layer: showing(history, true, true, [], true, [using("claude_plan", true)]),
  },
  "model-and-telegram-disconnected": {
    props,
    layer: showing(history, true, true, [], true, [using("openai_api", true), refusedBot]),
  },
  "telegram-disconnected": {
    props,
    layer: showing(history, true, true, [], true, [using("chatgpt_plan"), refusedBot]),
  },
  "telegram-disconnected-for-a-guest": {
    props,
    layer: showing(history, true, true, [], true, [
      using("chatgpt_plan"),
      { ...refusedBot, canReconnect: false },
    ]),
  },
  "telegram-reconnecting": {
    props,
    model: model({ reconnectingChannel: { kind: "telegram", account: "lumkin_home_bot" } }),
    layer: showing(history, true, true, [], true, [using("chatgpt_plan"), refusedBot]),
  },
  "transcription-disconnected": {
    props,
    layer: showing(history, true, true, [], true, [using("chatgpt_plan"), listening("refused")]),
  },
  "transcription-account": {
    props,
    layer: showing(history, true, true, [], true, [using("chatgpt_plan"), listening("account")]),
  },
  "search-connected": { props, layer: showing(searched) },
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
        reason: "QuotaExhaustedError",
      }),
    ),
  },
  "failed-plan-signed-out": {
    props,
    layer: showing(
      failedWith({
        message: "Claude Code here isn't signed in to the Claude plan any more.",
        reason: "AuthenticationError",
      }),
    ),
  },
  "failed-plan-signing-in-again": {
    props,
    model: model({ reconnecting: "claude" }),
    layer: showing(
      failedWith({
        message: "Claude Code here isn't signed in to the Claude plan any more.",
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
          reason: "AuthenticationError",
        },
        "openai_api",
      ),
    ),
  },
  "failed-connecting-again": {
    props,
    model: model({ reconnecting: "providers" }),
    layer: showing(
      failedWith(
        {
          message: "InvalidKey: Verify your API key is correct",
          reason: "AuthenticationError",
        },
        "openai_api",
      ),
    ),
  },
  "failed-out-of-credit": {
    props,
    layer: showing(
      failedWith({ message: "Quota exhausted.", reason: "QuotaExhaustedError" }, "openai_api"),
    ),
  },
  "failed-busy": {
    props,
    layer: showing(
      failedWith(
        {
          message: "Rate limit exceeded",
          reason: "RateLimitError",
          resetAt: props.now + 20 * minute,
        },
        "anthropic_api",
      ),
    ),
  },
  "failed-provider-error": {
    props,
    layer: showing(
      failedWith(
        {
          message: "Internal provider error: Overloaded",
          reason: "InternalProviderError",
        },
        "openai_api",
      ),
    ),
  },
  "failed-unreachable": {
    props,
    layer: showing(
      failedWith(
        {
          message: "TransportError: A network error occurred.",
          reason: "NetworkError",
        },
        "openai_api",
      ),
    ),
  },
  "failed-timeout": {
    props,
    layer: showing(
      failedWith({
        message: "No reply within 10 minutes.",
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
          reason: "ContentPolicyError",
        },
        "openai_api",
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
          reason: "InvalidRequestError",
        },
        "openai_api",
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
          arrived: false,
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
          queueId: uuid(3),
          time: today + (8 * 60 + 4) * minute,
          arrived: false,
        },
      ],
      count: 1,
    }),
    layer: showing(history),
  },
  "scrolled-up": { props, model: model({ atLatest: false }), layer: showing(history) },
  "sent-files": { props, layer: showing(sentFiles) },
  "files-from-lumkin": { props, layer: showing(filesFromLumkin) },
  "files-from-lumkin-without-steps": {
    props,
    layer: showing(filesFromLumkin, true, true, [], false),
  },
  audio: { props, layer: showing(audio) },
  videos: { props, layer: showing(videos) },
  "videos-of-unknown-shape": { props, layer: showing(videosOfUnknownShape) },
  "audio-words": { props, layer: showing(spoken) },
  "video-words": { props, layer: showing(spokenVideos) },
  "audio-listening": {
    props,
    layer: showing(history, true, true, [], true, undefined, [
      {
        id: uuid(60),
        content: [
          { ...recording, hash: "said-60", size: 11_000, seconds: 6, recorded: true as const },
        ],
        createdAt: today + (8 * 60 + 9) * minute,
      },
    ]),
  },
  "sent-file-not-downloaded": {
    props,
    layer: showing(notDownloaded, true, true, [
      { id: uuid(7), toolCallId: "call-files", kind: "large-files" },
    ]),
  },
  "sent-file-downloading": {
    props,
    layer: showing(history, true, true, [], true, undefined, [
      {
        id: uuid(60),
        content: [
          ...text("Our trip, from the drone"),
          {
            type: "file" as const,
            mediaType: "application/pdf",
            size: 12_000_000,
            name: "route.pdf",
            awaited: true as const,
            origin: { source: "telegram", ref: { chat: 42, message: 14, file: "route" } },
          },
        ],
        createdAt: today + (8 * 60 + 9) * minute,
      },
    ]),
  },
  attaching: {
    props,
    model: model({
      draft: "Which of these has the better view from the room?",
      attached: [
        attaching("file-1", dusk),
        attaching("file-2", larches, {
          _tag: "Uploading",
          progress: 0.35,
          preview: `/files/${larches.hash}`,
        }),
        attaching("file-3", quote, { _tag: "Uploading", progress: 0.8, preview: null }),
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
        attaching("file-2", film, { _tag: "Failed", failure: "Too large: at most 1 GB" }),
      ],
    }),
    layer: showing(history),
  },
  dropping: {
    props,
    model: model({ draft: "Which of these", dropping: true }),
    layer: showing(history),
  },
  "permission-ask": { props, layer: showing(askingToDraft, true, true, draftAsks) },
  "permission-ask-open": {
    props,
    model: model({ expandedAsk: "ask-call-permission" }),
    layer: showing(askingToDraft, true, true, draftAsks),
  },
  "permission-allowed": { props, layer: showing(drafted) },
  "google-ask": { props, layer: showing(askingForGmail, true, true, gmailAsks) },
  "two-asks": { props, layer: showing(askingForTwo, true, true, twoAsks) },
  "model-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-model", kind: "model" }, open: true },
    }),
    layer: showing(history, true, true, [{ id: uuid(7), toolCallId: "call-model", kind: "model" }]),
  },
  "google-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-connect", kind: "google" }, open: true },
    }),
    layer: showing(askingForTwo, true, true, twoAsks),
  },
  "files-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-files", kind: "files" }, open: true },
    }),
    layer: Layer.merge(
      showing(history, true, true, [{ id: uuid(7), toolCallId: "call-files", kind: "files" }]),
      statuses({ files: filesInBucket }),
    ),
  },
  "files-moved-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-files", kind: "files" }, open: true },
    }),
    layer: Layer.merge(
      showing(history, true, true, [{ id: uuid(7), toolCallId: "call-files", kind: "files" }]),
      statuses({ files: filesMoved }),
    ),
  },
  "files-deleting-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-files", kind: "files" }, open: true },
    }),
    layer: Layer.merge(
      showing(history, true, true, [{ id: uuid(7), toolCallId: "call-files", kind: "files" }]),
      statuses({ files: filesDeleting }),
    ),
  },
  "backups-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-backups", kind: "backups" }, open: true },
    }),
    layer: Layer.merge(
      showing(history, true, true, [{ id: uuid(7), toolCallId: "call-backups", kind: "backups" }]),
      statuses({ backups: backingUp }),
    ),
  },
  "transcription-drawer": {
    props,
    model: model({
      drawer: { ask: { id: uuid(7), toolCallId: "call-audio", kind: "transcription" }, open: true },
    }),
    layer: showing(history, true, true, [
      { id: uuid(7), toolCallId: "call-audio", kind: "transcription" },
    ]),
  },
  "google-ask-signing-in": {
    props,
    layer: Layer.merge(
      showing(askingForGmail, true, true, gmailAsks),
      statuses({ google: { clientSaved: true, canSetUp: true, accounts: [] } }),
    ),
  },
  "google-connected": { props, layer: showing(lookedInGmail) },
  "google-declined": { props, layer: showing(declinedGmail) },
  "google-another-account": {
    props,
    layer: Layer.merge(
      showing(addingAccount, true, true, addAsks),
      statuses({ google: { clientSaved: true, canSetUp: true, accounts: ["you@gmail.com"] } }),
    ),
  },
  "google-another-account-connected": { props, layer: showing(addedAccount) },
  "telegram-ask": { props, layer: showing(askingForTelegram, true, true, telegramAsks) },
  "telegram-connected": { props, layer: showing(connectedTelegram) },
});
