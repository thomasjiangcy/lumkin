import { describe, expect, it } from "@effect/vitest";

import type { ThreadEvent as ThreadEventSchema } from "@lumkin/api/events.ts";
import type { Connected as ConnectedSchema } from "@lumkin/api/providers.ts";
import { withoutFinishedSteps } from "@lumkin/api/steps.ts";
import { gap } from "@lumkin/words/around.ts";
import { uuid } from "#workbench/uuid.ts";
import { toolWords } from "./tool-words.ts";
import {
  dayOf,
  firstNew,
  folded,
  isOverfull,
  latestTurns,
  markArrived,
  parentOf,
  project,
  replyKeys,
  runningStep,
  summaryOf,
  threadLines,
  withSent,
  type Step,
} from "./thread.ts";

type ThreadEvent = typeof ThreadEventSchema.Type;
type Connected = typeof ConnectedSchema.Type;
type Unlogged = ThreadEvent extends infer E
  ? E extends ThreadEvent
    ? Omit<E, "id" | "seq" | "threadId" | "createdAt">
    : never
  : never;

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const text = (text: string) => [{ type: "text" as const, text }];
const zone = "Asia/Tokyo";
const hour = 3_600_000;
const midnight = Date.UTC(2026, 10, 30, 15);
const morning = midnight + 8 * hour;

let seq = 0;
const logged = (event: Unlogged): ThreadEvent => ({
  ...event,
  id: uuid(++seq),
  seq,
  threadId: uuid(1),
  createdAt: morning,
});

const input = (queueId: number, said: string, receivedAt = morning) =>
  logged({
    type: "input",
    data: { queueId: uuid(queueId), authorId: uuid(1), receivedAt, content: text(said) },
  });

const responded = (
  content: Extract<ThreadEvent, { type: "model-responded" }>["data"]["content"],
  stopReason: "stop" | "toolUse" | "error" = "stop",
) =>
  logged({
    type: "model-responded",
    data: { api: "a", provider: "p", model: "m", content, usage, stopReason },
  });

const finished = (reason: "done" | "failed" | "stopped") =>
  logged({ type: "turn-finished", data: { reason } });

const shell = {
  type: "toolCall" as const,
  id: "call-1",
  name: "workspace__shell",
  arguments: { command: "ls" },
};

describe("project", () => {
  it("shows a turn in order, with plain words for each tool", () => {
    const events = [
      input(1, "What's in my notes?"),
      responded([{ type: "thinking", thinking: "Let me look." }, shell], "toolUse"),
      logged({
        type: "tool-started",
        data: { toolCallId: "call-1" },
      }),
      logged({
        type: "tool-finished",
        data: { toolCallId: "call-1", isError: false },
      }),
      responded(text("Just `trip.md`.")),
      finished("done"),
    ];

    expect(project(events, [], zone)).toEqual({
      items: [
        { kind: "day", key: `day-${midnight}`, day: midnight },
        {
          kind: "you",
          key: `you-${uuid(1)}`,
          text: "What's in my notes?",
          files: [],
          time: morning,
        },
        {
          kind: "thought",
          key: `thought-${uuid(2)}-0`,
          seq: 2,
          heading: null,
          text: "Let me look.",
        },
        {
          kind: "tool",
          key: "tool-call-1",
          seq: 2,
          words: {
            doing: `running ${gap}`,
            done: `ran ${gap}`,
            code: "ls",
            once: "ran a command",
            several: expect.any(Function),
          },
          state: "done",
          outputIn: uuid(4),
          thread: null,
          failed: false,
        },
        { kind: "said", key: expect.stringMatching(/^said-/), seq: 5, text: "Just `trip.md`." },
      ],
      working: false,
    });
  });

  it("says in plain words what changing a setting or answering in a thread did", () => {
    expect(toolWords("settings__update", { key: "ui.show_steps", value: true })).toEqual({
      doing: "changing a setting",
      done: "changed a setting",
      several: expect.any(Function),
    });
    expect(toolWords("appearance__update", { name: "Ember" })).toMatchObject({
      doing: "changing how it looks",
      done: "changed how it looks",
    });
    expect(toolWords("appearance__read", {})).toEqual(toolWords("skill__read", {}));
    expect(toolWords("settings__update", {}).several?.(2)).toBe("changed 2 settings");
    expect(toolWords("thread__reply", {}).done).toBe("answered in a thread");
    expect(toolWords("thread__reply", {}).several?.(3)).toBe("answered in 3 threads");
    expect(toolWords("thread__transcribe", { from_messages: [3] }).done).toBe("transcribed audio");
    expect(toolWords("thread__fetch_files", { from_messages: [3] })).toMatchObject({
      doing: "getting your files",
      done: "got your files",
    });
    expect(toolWords("settings__connect", { service: "model" }).done).toBe("connected a model");
    expect(toolWords("settings__connect", { service: "google" }).done).toBe("connected Google");
    expect(toolWords("settings__connect", { service: "search" }).done).toBe(
      "got more web searches",
    );
    expect(toolWords("settings__connect", { service: "transcription" }).done).toBe(
      "turned on transcription",
    );
    expect(toolWords("settings__disconnect", { service: "transcription" }).done).toBe(
      "turned off transcription",
    );
    for (const input of [
      { service: "model", account: "chatgpt_plan" },
      { service: "chatgpt_plan" },
    ]) {
      expect(toolWords("settings__disconnect", input).done).toBe("disconnected your ChatGPT plan");
    }
    expect(toolWords("settings__disconnect", { service: "model" }).done).toBe(
      "disconnected a model",
    );
  });

  it("names a step from before its tool was renamed", () => {
    const events = [
      input(1, "Disconnect Google."),
      responded([{ type: "toolCall", id: "call-1", name: "disconnect", arguments: {} }], "toolUse"),
      logged({ type: "answered", data: { toolCallId: "call-1", answer: "connected" } }),
    ];

    expect(project(events, [], zone).items).toContainEqual(
      expect.objectContaining({ kind: "connected", words: "Used disconnect" }),
    );
  });

  it("says which services a script used, and which account was connected", () => {
    expect(toolWords("codemode", { code: 'return await email.search({ text: "x" })' })).toEqual({
      doing: "checking email",
      done: "checked email",
    });
    expect(toolWords("codemode", { code: "await email.list_drafts({})" }).done).toBe(
      "checked email",
    );
    expect(toolWords("codemode", { code: "await email.update_draft({ draft })" }).done).toBe(
      "drafted an email",
    );
    expect(toolWords("codemode", { code: "email.fetch_attachments({ attachments })" }).done).toBe(
      "got attachments",
    );
    expect(toolWords("codemode", { code: "await email.update({ thread })" }).done).toBe(
      "updated email",
    );
    expect(toolWords("codemode", { code: 'return await docs("email")' }).done).toBe("ran a script");

    const connect = {
      type: "toolCall" as const,
      id: "call-1",
      name: "settings__connect",
      arguments: {},
    };
    const asked = logged({
      type: "tool-finished",
      data: { toolCallId: "call-1", isError: false, asked: true },
    });
    const answered = (connected: Connected) =>
      logged({
        type: "answered",
        data: { toolCallId: "call-1", answer: "connected", connected },
      });
    const events = [
      input(1, "Connect my Google."),
      responded([connect], "toolUse"),
      asked,
      answered({ kind: "google", account: "you@gmail.com" }),
    ];

    expect(project(events, [], zone).items.find(({ kind }) => kind === "tool")).toMatchObject({
      words: { doing: "connecting Google", done: "connected you@gmail.com" },
      state: "done",
    });

    const bot = { ...connect, arguments: { service: "telegram" } };
    const connectedBot = [
      input(1, "Can I message you on Telegram?"),
      responded([bot], "toolUse"),
      asked,
      answered({ kind: "telegram", account: "lumkin_home_bot" }),
    ];

    expect(project(connectedBot, [], zone).items.find(({ kind }) => kind === "tool")).toMatchObject(
      {
        words: { doing: "connecting Telegram", done: "connected @lumkin_home_bot" },
        state: "done",
      },
    );

    const model = { ...connect, arguments: { service: "model" } };
    const connectedModel = [
      input(1, "Use my OpenAI key."),
      responded([model], "toolUse"),
      asked,
      answered({ kind: "model", provider: "openai_api" }),
    ];

    expect(
      project(connectedModel, [], zone).items.find(({ kind }) => kind === "tool"),
    ).toMatchObject({ words: { done: "connected OpenAI API" }, state: "done" });

    const permission = {
      ...connect,
      name: "settings__request_permission",
      arguments: { permission: "write_drafts" },
    };
    const allowed = project(
      [
        input(1, "Reply to the dentist."),
        responded([permission], "toolUse"),
        asked,
        answered({
          kind: "permission",
          service: "google",
          account: "you@gmail.com",
          permission: "write_drafts",
        }),
      ],
      [],
      zone,
    ).items;

    expect(allowed).toContainEqual(
      expect.objectContaining({
        kind: "connected",
        words: "Lumkin can write drafts in you@gmail.com",
      }),
    );
    expect(summaryOf(allowed.filter((item) => item.kind === "tool"))).toBe(
      "Got permission to write drafts",
    );

    const machine = { ...connect, name: "machines__add" };
    const added = [
      input(1, "Add my server."),
      responded([machine], "toolUse"),
      asked,
      answered({ kind: "machine", name: "optiplex" }),
    ];

    const { items } = project(added, [], zone);

    expect(items.find(({ kind }) => kind === "tool")).toMatchObject({
      words: { doing: "adding a machine", done: "added optiplex" },
      state: "done",
    });
    expect(items.find(({ kind }) => kind === "connected")).toMatchObject({
      words: "Added optiplex",
    });

    const invited = project(
      [
        input(1, "Invite Ana."),
        responded(
          [{ ...connect, name: "settings__invite_person", arguments: { name: "Ana" } }],
          "toolUse",
        ),
        asked,
        answered({ kind: "invite", name: "Ana" }),
      ],
      [],
      zone,
    ).items;

    expect(invited.find(({ kind }) => kind === "tool")).toMatchObject({
      words: { doing: "inviting Ana", done: "Ana joined" },
    });
  });

  it("waits on a card it asked with, then says how the owner answered", () => {
    const search = { type: "toolCall" as const, id: "call-1", name: "web__search", arguments: {} };
    const asked = [
      input(1, "What's the news?"),
      responded([search], "toolUse"),
      logged({
        type: "tool-finished",
        data: { toolCallId: "call-1", isError: false, asked: true },
      }),
      responded([{ type: "text", text: "I need web search for that." }]),
      finished("done"),
    ];
    const toolOf = (events: ReadonlyArray<ThreadEvent>) =>
      project(events, [], zone).items.find(({ kind }) => kind === "tool");

    expect(toolOf(asked)).toMatchObject({ state: "waiting" });

    const connected = [
      ...asked,
      logged({
        type: "answered",
        data: { toolCallId: "call-1", answer: "connected", connected: { kind: "search" } },
      }),
    ];

    expect(toolOf(connected)).toMatchObject({ state: "done" });
    expect(project(connected, [], zone).items.at(-1)).toMatchObject({
      kind: "connected",
      words: "Connected Parallel",
    });

    const declined = [
      ...asked,
      logged({ type: "answered", data: { toolCallId: "call-1", answer: "declined" } }),
    ];

    expect(toolOf(declined)).toMatchObject({ state: "skipped" });
    expect(project(declined, [], zone).items.some(({ kind }) => kind === "connected")).toBe(false);
  });

  it("takes a thought's heading from its first line, and leaves out thoughts with no words", () => {
    const events = [
      input(1, "Any concerts?"),
      responded([
        {
          type: "thinking",
          thinking: "**Searching for concert listings**\n\nI'll look up this week.",
        },
        { type: "thinking", thinking: "## Picking venues\nOnly nearby ones." },
        { type: "thinking", thinking: "  " },
        ...text("Here's what's on."),
      ]),
      finished("done"),
    ];

    expect(project(events, [], zone).items.filter((item) => item.kind === "thought")).toEqual([
      {
        kind: "thought",
        key: expect.stringMatching(/-0$/),
        seq: events[1]?.seq,
        heading: "Searching for concert listings",
        text: "I'll look up this week.",
      },
      {
        kind: "thought",
        key: expect.stringMatching(/-1$/),
        seq: events[1]?.seq,
        heading: "Picking venues",
        text: "Only nearby ones.",
      },
    ]);
  });

  it("shows a waiting message as taken in, under the same key, and that Lumkin is working", () => {
    const waiting = { id: uuid(7), content: text("Hello"), createdAt: morning };

    const before = project([], [waiting], zone);
    const after = project([input(7, "Hello")], [], zone);

    expect(before.items.map(({ key }) => key)).toEqual(after.items.map(({ key }) => key));
    expect(after.items.at(-1)).toEqual({ kind: "pending", key: "pending-2", doing: null });
    expect(after.working).toBe(true);
  });

  it("leaves out failed model calls, and says when a turn failed", () => {
    const events = [input(1, "Hello"), responded(text("Partial"), "error"), finished("failed")];

    expect(project(events, [], zone).items.map(({ kind }) => kind)).toEqual([
      "day",
      "you",
      "failed",
    ]);
  });

  it("says why a turn failed, from its last failed call, and only for that turn", () => {
    const limit = {
      message: "You've hit your 5-hour limit",
      reason: "QuotaExhaustedError",
      resetAt: morning + hour,
    };
    const events = [
      input(1, "Hello"),
      logged({
        type: "model-responded",
        data: {
          api: "claude-code",
          provider: "anthropic",
          model: "m",
          content: [],
          usage,
          stopReason: "error",
          error: limit,
        },
      }),
      finished("failed"),
      input(2, "Again"),
      finished("failed"),
    ];
    const failed = project(events, [], zone).items.filter((item) => item.kind === "failed");

    expect(failed.map((item) => item.why)).toEqual([limit, null]);
  });

  it("says when a turn was stopped, and which tool it stopped", () => {
    const events = [
      input(1, "How big are my photos?"),
      responded([shell], "toolUse"),
      logged({
        type: "tool-started",
        data: { toolCallId: "call-1" },
      }),
      logged({
        type: "tool-finished",
        data: { toolCallId: "call-1", isError: true, stopped: true },
      }),
      finished("stopped"),
    ];
    const { items, working } = project(events, [], zone);

    expect(items.slice(2)).toEqual([
      {
        kind: "tool",
        key: "tool-call-1",
        seq: events[1]?.seq,
        words: {
          doing: `running ${gap}`,
          done: `ran ${gap}`,
          code: "ls",
          once: "ran a command",
          several: expect.any(Function),
        },
        state: "stopped",
        outputIn: null,
        thread: null,
        failed: false,
      },
      { kind: "stopped", key: expect.stringMatching(/^stopped-/), seq: events.at(-1)?.seq },
    ]);
    expect(working).toBe(false);
  });

  it("marks each day once, before its first message", () => {
    const events = [
      input(1, "Morning", morning),
      input(2, "Later", morning + hour),
      input(3, "Next day", morning + 24 * hour),
    ];

    expect(project(events, [], zone).items.map(({ kind }) => kind)).toEqual([
      "day",
      "you",
      "you",
      "day",
      "you",
      "pending",
    ]);
  });
});

const call = (id: string, name: string) => ({
  type: "toolCall" as const,
  id,
  name,
  arguments: {},
});

const done = (toolCallId: string, isError = false) =>
  logged({ type: "tool-finished", data: { toolCallId, isError } });

describe("folded", () => {
  it("folds a turn's thoughts and calls into lines, leaving what it said between them and the answer", () => {
    const events = [
      input(1, "Where should I stay?"),
      responded(
        [{ type: "thinking", thinking: "Search first." }, call("call-1", "web__search")],
        "toolUse",
      ),
      done("call-1"),
      responded([...text("Two look good. Checking one."), call("call-2", "web__fetch")], "toolUse"),
      done("call-2"),
      responded(text("Stay at Tombo-no-yu.")),
      finished("done"),
    ];
    const { items, working } = project(events, [], zone);
    const lines = folded(items, working);

    expect(lines.map(({ kind }) => kind)).toEqual(["day", "you", "steps", "said", "steps", "said"]);
    expect(lines[2]).toMatchObject({
      key: expect.stringMatching(/^steps-thought-/),
      running: false,
      pending: null,
      steps: [{ kind: "thought" }, { kind: "tool" }],
    });
    expect(lines[3]).toMatchObject({ text: "Two look good. Checking one." });
    expect(lines[5]).toMatchObject({ text: "Stay at Tombo-no-yu." });
  });

  it("keeps the line's key as steps come in, and takes over the wait while the turn runs", () => {
    const first = [
      input(1, "Where should I stay?"),
      responded([call("call-1", "web__search")], "toolUse"),
    ];
    const later = [...first, done("call-1")];
    const lineOf = (events: ReadonlyArray<ThreadEvent>) => {
      const { items, working } = project(events, [], zone);
      return folded(items, working);
    };

    expect(lineOf(first).at(-1)).toMatchObject({
      key: "steps-tool-call-1",
      running: true,
      pending: null,
    });
    expect(lineOf(later).map(({ kind }) => kind)).toEqual(["day", "you", "steps"]);
    expect(lineOf(later).at(-1)).toMatchObject({
      key: "steps-tool-call-1",
      running: true,
      pending: expect.stringMatching(/^pending-/),
    });
  });

  it("works on after saying what it's about to do, and no longer once it has answered", () => {
    const events = [
      input(1, "Where should I stay?"),
      responded([...text("I'll look."), call("call-1", "web__search")], "toolUse"),
    ];
    const later = [...events, done("call-1")];
    const lineOf = (events: ReadonlyArray<ThreadEvent>) => {
      const { items, working } = project(events, [], zone);
      return folded(items, working).slice(2);
    };

    expect(lineOf(events)).toMatchObject([{ kind: "said" }, { kind: "steps", running: true }]);
    expect(lineOf(later)).toMatchObject([
      { kind: "said" },
      { kind: "steps", running: true, pending: expect.stringMatching(/^pending-/) },
    ]);
    expect(lineOf([...later, responded(text("Stay at Tombo-no-yu."))])).toMatchObject([
      { kind: "said" },
      { kind: "steps", running: false, pending: null },
      { kind: "said" },
    ]);
  });

  it("says what still runs under the answer to another message, until its result is there", () => {
    const events = [
      input(1, "Watch this."),
      responded([call("call-1", "workspace__watch")], "toolUse"),
      logged({
        type: "tool-started",
        data: { toolCallId: "call-1" },
      }),
      input(2, "When's my dentist?"),
    ];
    const answered = [...events, responded(text("At 10:30."))];
    const lineOf = (events: ReadonlyArray<ThreadEvent>) => {
      const { items, working } = project(events, [], zone);
      return folded(items, working).slice(2);
    };
    const read = [...answered, done("call-1")];

    expect(lineOf(events)).toMatchObject([{ kind: "you" }, { kind: "pending", doing: null }]);
    expect(lineOf(answered)).toMatchObject([
      { kind: "you" },
      { kind: "said", text: "At 10:30." },
      { kind: "pending", doing: { doing: expect.any(String) } },
    ]);
    expect(lineOf(read)).toMatchObject([
      { kind: "you" },
      { kind: "said", text: "At 10:30." },
      { kind: "steps", running: true, steps: [{ key: "tool-call-1", state: "done" }] },
    ]);
    expect(lineOf([...read, responded(text("Here's the recipe."))])).toMatchObject([
      { kind: "you" },
      { kind: "said", text: "At 10:30." },
      { kind: "steps", steps: [{ key: "tool-call-1", state: "done" }] },
      { kind: "said", text: "Here's the recipe." },
    ]);
  });

  it("keeps a card below the reply, when it came while another step carried on", () => {
    const started = (id: string) => logged({ type: "tool-started", data: { toolCallId: id } });
    const { items } = project(
      [
        input(1, "Watch this, and draft the email."),
        responded([call("call-1", "email__draft"), call("call-2", "workspace__watch")], "toolUse"),
        started("call-1"),
        started("call-2"),
        input(2, "When's my dentist?"),
        responded(text("At 10:30.")),
        logged({
          type: "tool-finished",
          data: { toolCallId: "call-1", isError: false, held: "draft-1" },
        }),
        done("call-2"),
        responded(text("Both are done.")),
        finished("done"),
      ],
      [],
      zone,
    );

    expect(items.slice(3).map(({ kind }) => kind)).toEqual([
      "said",
      "tool",
      "tool",
      "said",
      "held",
    ]);
  });

  it("says a step was skipped when it was held back", () => {
    const { items } = project(
      [
        input(1, "Add eggs."),
        responded([call("call-1", "settings__connect")], "toolUse"),
        logged({
          type: "tool-finished",
          data: { toolCallId: "call-1", isError: true, skipped: true },
        }),
      ],
      [],
      zone,
    );

    expect(items).toContainEqual(expect.objectContaining({ kind: "tool", state: "skipped" }));
  });

  it("leaves a message with no steps as it was, and a line for each message's own steps", () => {
    const events = [
      input(1, "Hi"),
      responded(text("Hello.")),
      finished("done"),
      input(2, "What time is it?"),
      responded([call("call-1", "current_time")], "toolUse"),
      done("call-1"),
      responded(text("Eight.")),
      finished("done"),
    ];
    const { items, working } = project(events, [], zone);

    expect(folded(items, working).map(({ kind }) => kind)).toEqual([
      "day",
      "you",
      "said",
      "you",
      "steps",
      "said",
    ]);
  });

  it("keeps the reply to a card, and starts a new line of steps once it's answered", () => {
    const events = [
      input(1, "What's new?"),
      responded([call("call-1", "web__search")], "toolUse"),
      logged({
        type: "tool-finished",
        data: { toolCallId: "call-1", isError: false, asked: true },
      }),
      responded(text("I need web search for that.")),
      finished("done"),
      logged({
        type: "answered",
        data: { toolCallId: "call-1", answer: "connected", connected: { kind: "search" } },
      }),
      responded([call("call-2", "web__search")], "toolUse"),
      done("call-2"),
      responded(text("Here's the news.")),
      finished("done"),
    ];
    const { items, working } = project(events, [], zone);

    expect(folded(items, working).map(({ kind }) => kind)).toEqual([
      "day",
      "you",
      "steps",
      "said",
      "connected",
      "steps",
      "said",
    ]);
  });
});

const tool = (name: string, args: object = {}, changes: object = {}): Step => ({
  kind: "tool",
  key: `tool-${name}`,
  seq: 1,
  words: toolWords(name, args),
  state: "done",
  outputIn: null,
  thread: null,
  failed: false,
  ...changes,
});

describe("summaryOf", () => {
  it("counts each kind of call in the order it first came, failed ones too", () => {
    expect(
      summaryOf([
        tool("web__search"),
        tool("web__fetch"),
        tool("web__search"),
        tool("web__fetch"),
        tool("web__fetch", {}, { failed: true }),
        tool("codemode", { code: "email.read({ thread })" }),
      ]),
    ).toBe("Searched the web twice, read 3 pages, checked email");
  });

  it("names three kinds, then how many more", () => {
    expect(
      summaryOf([
        tool("workspace__read"),
        tool("web__search"),
        tool("workspace__shell"),
        tool("workspace__edit"),
        tool("workspace__write"),
        tool("workspace__read"),
      ]),
    ).toBe("Read 2 files, searched the web, ran a command and 2 more");
  });

  it("says a turn only thought it over, and what was skipped", () => {
    expect(summaryOf([{ kind: "thought", key: "t", seq: 1, heading: null, text: "Hm." }])).toBe(
      "Thought it over",
    );
    expect(summaryOf([tool("settings__connect", {}, { state: "skipped" })])).toBe(
      "Skipped connecting Google",
    );
  });
});

describe("runningStep", () => {
  it("shows a running call over one not started, and never one waiting on the owner", () => {
    const asked = tool("web__fetch", {}, { state: "asked" });
    const running = tool("workspace__shell", {}, { state: "running" });
    const waiting = tool("settings__connect", {}, { state: "waiting" });

    expect(runningStep([tool("web__search"), asked, waiting, running])).toBe(running);
    expect(runningStep([waiting, asked])).toBe(asked);
    expect(runningStep([tool("web__search"), waiting])).toBe(null);
  });
});

describe("threadLines", () => {
  const on = (id: string, parentEventId: string) => ({
    id,
    parentEventId,
    replies: 1,
    latest: "Booked.",
    working: false,
    unread: false,
    asking: false,
  });

  it("puts a thread under your message, or under the last of Lumkin's words", () => {
    const asked = input(1, "Find me flights.");
    const said = responded([
      { type: "text", text: "Two fit." },
      { type: "toolCall", id: "call-1", name: "search", arguments: {} },
      { type: "text", text: "Shall I book one?" },
      { type: "text", text: " " },
    ]);
    const lines = threadLines([asked, said], [on(uuid(2), asked.id), on(uuid(3), said.id)], []);

    expect([...lines].map(([key, { id }]) => [key, id])).toEqual([
      [`you-${uuid(1)}`, uuid(2)],
      [`said-${said.id}-2`, uuid(3)],
    ]);
  });

  it("puts it under your message by the key this page sent it with", () => {
    const asked = input(7, "Find me flights.");
    const sent = [
      {
        key: "sent-1",
        text: "Find me flights.",
        files: [],
        queueId: uuid(7),
        time: morning,
        arrived: false,
      },
    ];

    expect([...threadLines([asked], [on(uuid(2), asked.id)], sent).keys()]).toEqual(["sent-1"]);
  });
});

describe("handing a message to a thread", () => {
  it("shows nothing in main, where its thread's line says it", () => {
    const asked = input(1, "Find flights to Kyoto.");
    const handed = responded(
      [
        {
          type: "toolCall",
          id: "call-9",
          name: "thread__reply",
          arguments: { messageId: asked.seq },
        },
      ],
      "toolUse",
    );
    const events = [asked, handed, done("call-9"), finished("done")];

    expect(project(events, [], zone).items.map(({ kind }) => kind)).toEqual(["day", "you"]);
  });
});

describe("firstNew", () => {
  it("finds the first of what Lumkin did after the last event read, tools and all", () => {
    const asked = input(1, "Book a ryokan.");
    const called = responded([shell], "toolUse");
    const ran = logged({
      type: "tool-finished",
      data: { toolCallId: shell.id, isError: false },
    });
    const said = responded([{ type: "text", text: "Booked." }]);
    const events = [asked, called, ran, said];
    const items = folded(project(events, [], zone).items, false);

    expect(firstNew(items, asked.seq)).toBe(items.find(({ kind }) => kind === "steps")?.key);
    expect(firstNew(items, ran.seq)).toBe(`said-${said.id}-1`);
    expect(firstNew(items, said.seq)).toBeNull();
  });
});

describe("replyKeys", () => {
  it("knows each of Lumkin's replies by its last words, and not your messages", () => {
    const asked = input(1, "Find me flights.");
    const said = responded([
      { type: "text", text: "Two fit." },
      { type: "text", text: "Shall I book one?" },
    ]);
    const called = responded([{ type: "toolCall", id: "call-1", name: "search", arguments: {} }]);
    const looking = responded([...text("I'll look."), call("call-2", "web__search")], "toolUse");

    expect([...replyKeys([asked, looking, said, called])]).toEqual([
      [`said-${said.id}-1`, said.id],
    ]);
  });
});

describe("parentOf", () => {
  it("is your message, or Lumkin's words without what it did for them", () => {
    const asked = input(1, "Find me flights.");
    const said = responded([
      { type: "toolCall", id: "call-1", name: "search", arguments: {} },
      { type: "text", text: "Two fit." },
    ]);

    expect(parentOf(asked, zone).map(({ kind }) => kind)).toEqual(["you"]);
    expect(parentOf(said, zone)).toEqual([
      { kind: "said", key: `said-${said.id}-1`, seq: said.seq, text: "Two fit." },
    ]);
  });
});

describe("a thread's days", () => {
  const days = (items: ReadonlyArray<{ readonly kind: string }>) =>
    items.filter(({ kind }) => kind === "day").length;
  const today = dayOf(morning, zone);

  it("says only a day later than the one it carries on from", () => {
    expect(days(project([input(1, "Book it.")], [], zone).items)).toBe(1);
    expect(days(project([input(1, "Book it.")], [], zone, today).items)).toBe(0);
    expect(days(project([input(1, "Book it.", morning + 24 * hour)], [], zone, today).items)).toBe(
      1,
    );
  });

  it("puts no day over a message sent from this page that day", () => {
    const sent = [
      { key: "sent-1", text: "Book it.", files: [], queueId: null, time: null, arrived: false },
    ];

    expect(days(withSent([], sent, morning, zone))).toBe(1);
    expect(days(withSent([], sent, morning, zone, today))).toBe(0);
  });
});

describe("letting go of older turns", () => {
  const turns = (count: number) =>
    Array.from({ length: count }, (_, turn) => [
      input(turn, `Turn ${turn + 1}`),
      logged({ type: "turn-finished", data: { reason: "done" } }),
    ]).flat();
  const all = Number.MAX_SAFE_INTEGER;

  it("holds 75 turns before it's too many", () => {
    expect(isOverfull(turns(75), all)).toBe(false);
    expect(isOverfull(turns(76), all)).toBe(true);
    expect(isOverfull([...turns(75), input(80, "And now?")], all)).toBe(false);
  });

  it("keeps the latest 50 turns and the one still going, and says where the rest end", () => {
    const events = [...turns(76), input(80, "And now?")];

    expect(latestTurns(events)).toEqual({
      events: events.slice(52),
      earlier: (events[51]?.seq ?? 0) + 1,
    });
    expect(latestTurns(turns(50))).toBeNull();
  });

  it("keeps what's new until it has been read", () => {
    const events = turns(80);

    expect(isOverfull(events, events[59]?.seq ?? 0)).toBe(true);
    expect(isOverfull(events, events[58]?.seq ?? 0)).toBe(false);
  });

  it("doesn't show a message you sent again once its turn is let go", () => {
    const sent = [
      {
        key: "sent-1",
        text: "Book it.",
        files: [],
        queueId: uuid(7),
        time: morning,
        arrived: false,
      },
    ];
    const arrived = markArrived(sent, [input(7, "Book it.")]);

    expect(withSent([], markArrived(sent, []), morning, zone).map(({ key }) => key)).toContain(
      "sent-1",
    );
    expect(withSent([], arrived, morning, zone)).toEqual([]);
  });
});

describe("withoutFinishedSteps", () => {
  it("keeps the line saying what was connected", () => {
    const events = [
      input(1, "Add my server."),
      responded([call("call-1", "machines__add")], "toolUse"),
      logged({
        type: "tool-finished",
        data: { toolCallId: "call-1", isError: false, asked: true },
      }),
      responded(text("Go ahead.")),
      finished("done"),
      logged({
        type: "answered",
        data: {
          toolCallId: "call-1",
          answer: "connected",
          connected: { kind: "machine", name: "optiplex" },
        },
      }),
      responded(text("It's here.")),
      finished("done"),
    ];

    expect(project(withoutFinishedSteps(events), [], zone).items).toMatchObject([
      { kind: "day" },
      { kind: "you" },
      { kind: "said" },
      { kind: "connected", words: "Added optiplex" },
      { kind: "said" },
    ]);
  });

  const thinking = { type: "thinking" as const, thinking: "Where to look?" };
  const said = (text: string) => ({ type: "text" as const, text });
  const hidden = (events: Parameters<typeof withoutFinishedSteps>[0]) =>
    folded(project(events, [], zone).items, false).filter(({ kind }) => kind !== "steps");

  it("leaves a finished turn looking as it did with its steps hidden, and the same when done twice", () => {
    const events = [
      input(1, "Book a ryokan."),
      responded([thinking, said("Looking."), call("call-1", "workspace__shell")], "toolUse"),
      done("call-1"),
      input(2, "With a bath."),
      responded([call("call-2", "workspace__shell")], "toolUse"),
      done("call-2"),
      responded([thinking, said("Booked."), said("Anything else?")]),
      finished("done"),
      input(3, "No."),
      responded([said("I'll answer there."), call("call-3", "thread__reply")], "toolUse"),
      done("call-3"),
      responded([]),
      finished("done"),
    ];
    const trimmed = withoutFinishedSteps(events);

    expect(project(trimmed, [], zone).items).toEqual(hidden(events));
    expect(withoutFinishedSteps(trimmed)).toEqual(trimmed);
    expect(JSON.stringify(trimmed)).toMatch(/Looking/);
    expect(JSON.stringify(trimmed)).not.toMatch(/shell|Where to look/);
  });

  it("keeps the files Lumkin sent, before the words that follow them", () => {
    const list = {
      type: "file" as const,
      hash: "a1",
      mediaType: "application/pdf",
      size: 84_000,
      name: "Tokyo packing list.pdf",
    };
    const sending = logged({
      type: "tool-finished",
      data: { toolCallId: "call-1", isError: false, sent: [list] },
    });
    const events = [
      input(1, "Make me a packing list."),
      responded([call("call-1", "thread__send_files")], "toolUse"),
      sending,
      responded(text("Here you go.")),
      finished("done"),
    ];
    const trimmed = withoutFinishedSteps(events);

    expect(project(trimmed, [], zone).items).toMatchObject([
      { kind: "day" },
      { kind: "you" },
      { kind: "files", key: `files-${sending.id}`, files: [list] },
      { kind: "said", text: "Here you go." },
    ]);
    expect(project(trimmed, [], zone).items).toEqual(hidden(events));
    expect(firstNew(hidden(events), sending.seq - 1)).toBe(`files-${sending.id}`);
  });

  it("keeps why a turn failed, and only that", () => {
    const failing = (message: string) =>
      logged({
        type: "model-responded",
        data: {
          api: "a",
          provider: "p",
          model: "m",
          content: [said("Half an ans")],
          usage,
          stopReason: "error",
          error: { message },
        },
      });
    const events = [
      input(1, "Hi."),
      failing("Busy."),
      responded([call("call-1", "workspace__shell")], "toolUse"),
      failing("Down."),
      finished("failed"),
    ];
    const trimmed = withoutFinishedSteps(events);

    expect(project(trimmed, [], zone).items).toEqual(hidden(events));
    expect(trimmed).toHaveLength(3);
  });

  it("leaves the turn in progress alone", () => {
    const running = [input(1, "Hi."), responded([call("call-1", "workspace__shell")], "toolUse")];

    expect(withoutFinishedSteps(running)).toEqual(running);
  });
});

describe("a message from an automation", () => {
  const sent = (said: string) =>
    logged({
      type: "sent",
      data: { automationId: uuid(1), name: "Calls", runThreadId: uuid(9), content: text(said) },
    });

  it("stands on its own, under its day, and can be replied to", () => {
    const before = [input(1, "Hi.", midnight - hour), responded(text("Hello.")), finished("done")];
    const message = sent("Call Mum.");
    const events = [...before, message, finished("done")];
    const { items, working } = project(events, [], zone);

    expect(working).toBe(false);
    expect(folded(items, working).slice(-2)).toEqual([
      { kind: "day", key: `day-${midnight}`, day: midnight },
      {
        kind: "sent",
        key: `sent-${message.id}`,
        seq: message.seq,
        automationId: uuid(1),
        name: "Calls",
        text: "Call Mum.",
        time: message.createdAt,
        event: null,
      },
    ]);
    expect(replyKeys(events).get(`sent-${message.id}`)).toBe(message.id);
    expect(parentOf(message, zone).at(-1)).toMatchObject({ kind: "sent", text: "Call Mum." });
    expect(firstNew(items, message.seq - 1)).toBe(`sent-${message.id}`);
  });

  it("stays when finished steps are left out", () => {
    const events = [sent("Call Mum."), finished("done")];

    expect(withoutFinishedSteps(events)).toEqual(events);
  });
});

it("shows a run that failed on its own, under its day, even with steps left out", () => {
  const error = { message: "", reason: "NetworkError" };
  const before = [input(1, "Hi.", midnight - hour), responded(text("Hello.")), finished("done")];
  const failure = logged({
    type: "run-failed",
    data: { automationId: uuid(1), name: "Calls", runThreadId: uuid(9), error },
  });
  const events = [...before, failure, finished("done")];
  const { items, working } = project(events, [], zone);

  expect(working).toBe(false);
  expect(folded(items, working).slice(-2)).toEqual([
    { kind: "day", key: `day-${midnight}`, day: midnight },
    {
      kind: "run-failed",
      key: `failed-${failure.id}`,
      seq: failure.seq,
      name: "Calls",
      why: error,
    },
  ]);
  expect(withoutFinishedSteps(events)).toContain(failure);
  expect(firstNew(items, failure.seq - 1)).toBe(`failed-${failure.id}`);
});

it("puts a letter under what Lumkin says about it, and keeps it out of the steps", () => {
  const compose = { ...shell, id: "call-letter", name: "email__compose", arguments: {} };
  const events = [
    input(1, "Ask Cy about dinner"),
    responded([compose], "toolUse"),
    logged({
      type: "tool-finished",
      data: { toolCallId: "call-letter", isError: false, held: uuid(77) },
    }),
    responded(text("How's this?")),
    finished("done"),
  ];
  const kinds = (events: ReadonlyArray<ThreadEvent>) =>
    folded(project(events, [], zone).items, false).map(({ kind }) => kind);

  expect(kinds(events)).toEqual(["day", "you", "steps", "said", "held"]);
  expect(kinds(withoutFinishedSteps(events))).toEqual(["day", "you", "said", "held"]);
});

it("shows a card Lumkin sent by itself as the card, not as a message", () => {
  const events = [
    logged({
      type: "sent",
      data: {
        automationId: uuid(80),
        name: "Heads-up",
        runThreadId: uuid(81),
        card: { id: uuid(82), group: "The Lims", why: "Cy asked." },
        content: [{ type: "text", text: "Ana isn't free." }],
      },
    }),
    finished("done"),
  ];

  expect(project(events, [], zone).items.slice(1)).toMatchObject([{ kind: "held", id: uuid(82) }]);
});
