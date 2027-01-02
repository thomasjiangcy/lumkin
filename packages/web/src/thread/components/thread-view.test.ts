import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Scene } from "@effect/ui/testing";
import { expect, it } from "@effect/vitest";
import { Component } from "@effect/ui";
import { HtmlCommand } from "@effect/ui/html";
import { DateTime, Effect } from "effect";

import type { ModelFailure } from "@lumkin/api/events.ts";
import { uuid } from "#workbench/uuid.ts";

import { Counting, FollowLatest, NearEarlier, latest } from "./follow-latest.ts";
import { SlidesToFit } from "./slides-to-fit.ts";
import {
  ThreadView,
  SendMessage,
  UploadFile,
  LetGo,
  MarkRead,
  StopTurn,
  ThreadViewEvents,
  WaitToWelcome,
} from "./thread-view.ts";
import { ThreadViewMessage } from "./thread-view-message.ts";
import { LongWords } from "./long-words.ts";
import { ToolOutput } from "./tool-output.ts";
import { TelegramAsk, TelegramAskEvents } from "./telegram-ask.ts";
import { WhatsAppAsk, WhatsAppAskEvents } from "./whatsapp-ask.ts";
import { PastedFiles, writing } from "./composer.ts";
import { ModelDisconnected, ModelDisconnectedEvents } from "./model-disconnected.ts";
import { ModelCard, ModelCardEvents } from "./model-card.ts";

const props = {
  thread: "main" as const,
  on: null,
  open: null,
  showing: null,
  now: Date.UTC(2026, 10, 30, 23),
  timeZone: "Asia/Tokyo",
  enterSends: true,
  origin: "https://lumkin.example",
};
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const asked = {
  type: "input" as const,
  data: {
    queueId: uuid(1),
    authorId: uuid(1),
    receivedAt: props.now,
    content: [{ type: "text" as const, text: "What's in my notes?" }],
  },
};

const thread = {
  waiting: [],
  asks: [],
  held: [],
  parent: null,
  earlier: null,
  readUpTo: null,
  threads: [],
  connections: [{ kind: "model" as const, provider: "chatgpt_plan" as const, refused: false }],
  showSteps: true,
  appearance: { name: null, colours: null, worn: null },
  connected: true,
  browser: null,
  newSignIns: [],
  release: null,
  updatedTo: null,
  events: [
    { ...asked, id: uuid(1), seq: 1, threadId: uuid(1), createdAt: props.now },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [
          {
            type: "toolCall" as const,
            id: "call-1",
            name: "workspace__shell",
            arguments: { command: "ls" },
          },
        ],
        usage,
        stopReason: "toolUse" as const,
      },
      id: uuid(2),
      seq: 2,
      threadId: uuid(1),
      createdAt: props.now,
    },
    {
      type: "tool-finished" as const,
      data: {
        toolCallId: "call-1",
        content: [{ type: "text" as const, text: "trip.md" }],
        isError: false,
      },
      id: uuid(3),
      seq: 3,
      threadId: uuid(1),
      createdAt: props.now,
    },
  ],
};

const tool = HtmlLocator.role("button", { name: "Ran ls" });
const step = (name: string) =>
  Locator.inside(
    HtmlLocator.role("group", { name: "Steps" }),
    HtmlLocator.role("button", { name }),
  );
const thinkingLine = HtmlLocator.role("button", { name: "Thinking" });

it.live("greets the owner before anything has been said", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        events: [],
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
        showSteps: true,
        appearance: { name: null, colours: null, worn: null },
        connected: true,
        browser: null,
        newSignIns: [],
        release: null,
        updatedTo: null,
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(HtmlLocator.role("heading"))
      .toHaveText("Good morning.");
  }),
);

it.live("opens a turn's line to its steps, and a step to what it gave back, and closes it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    const outputs = () => Scene.children(scene.view, ToolOutput).map(({ props }) => props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", thread)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .expect(tool)
      .toBeAbsent()
      .click(thinkingLine)
      .expect(thinkingLine)
      .toHaveAttributes({ "aria-expanded": "true" })
      .check(() => expect(outputs()).toEqual([]))
      .click(tool)
      .expect(tool)
      .toHaveAttributes({ "aria-expanded": "true" })
      .check(() => expect(outputs()).toEqual([{ thread: "main", eventId: uuid(3) }]))
      .click(tool)
      .check(() => expect(outputs()).toEqual([]));
  }),
);

it.live("shows what two steps gave back at once, and closes one without the other", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const finished = (id: number, toolCallId: string, text: string) => ({
      type: "tool-finished" as const,
      data: { toolCallId, content: [{ type: "text" as const, text }], isError: false },
      id: uuid(id),
      seq: id,
      threadId: uuid(1),
      createdAt: props.now,
    });
    const first = step("Ran ls");
    const second = step("Ran pwd");
    const outputs = () => Scene.children(scene.view, ToolOutput).map(({ props }) => props);
    const listed = { thread: "main", eventId: uuid(3) };
    const located = { thread: "main", eventId: uuid(4) };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...thread,
        events: [
          { ...asked, id: uuid(1), seq: 1, threadId: uuid(1), createdAt: props.now },
          {
            type: "model-responded" as const,
            data: {
              api: "a",
              provider: "p",
              model: "m",
              content: [
                {
                  type: "toolCall" as const,
                  id: "call-1",
                  name: "workspace__shell",
                  arguments: { command: "ls" },
                },
                {
                  type: "toolCall" as const,
                  id: "call-2",
                  name: "workspace__shell",
                  arguments: { command: "pwd" },
                },
              ],
              usage,
              stopReason: "toolUse" as const,
            },
            id: uuid(2),
            seq: 2,
            threadId: uuid(1),
            createdAt: props.now,
          },
          finished(3, "call-1", "trip.md"),
          finished(4, "call-2", "/home/lumkin"),
        ],
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .click(thinkingLine)
      .click(first)
      .click(second)
      .check(() => expect(outputs()).toEqual([listed, located]))
      .click(first)
      .check(() => expect(outputs()).toEqual([located]))
      .click(second)
      .check(() => expect(outputs()).toEqual([]));
  }),
);

it.live("says the running call on the turn's line, and opens a step before it's done", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const command = "du -sh ~/Pictures/2026 ~/Pictures/Lightroom | sort -rh";
    const line = HtmlLocator.role("button", { name: `Running ${command}` });
    const running = step(`Running ${command}`);
    const started = (id: number, toolCallId: string, name: string) => ({
      type: "tool-started" as const,
      data: { toolCallId, name, arguments: {} },
      id: uuid(id),
      seq: id,
      threadId: uuid(1),
      createdAt: props.now,
    });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...thread,
        events: [
          { ...asked, id: uuid(1), seq: 1, threadId: uuid(1), createdAt: props.now },
          {
            type: "model-responded" as const,
            data: {
              api: "a",
              provider: "p",
              model: "m",
              content: [
                {
                  type: "toolCall" as const,
                  id: "call-1",
                  name: "workspace__shell",
                  arguments: { command },
                },
                { type: "toolCall" as const, id: "call-2", name: "current_time", arguments: {} },
              ],
              usage,
              stopReason: "toolUse" as const,
            },
            id: uuid(2),
            seq: 2,
            threadId: uuid(1),
            createdAt: props.now,
          },
          started(3, "call-1", "workspace__shell"),
          started(4, "call-2", "current_time"),
        ],
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(line)
      .toHaveCount(1)
      .click(line)
      .expect(step("Checking the time"))
      .toBeDisabled()
      .click(running)
      .expect(running)
      .toHaveAttributes({ "aria-expanded": "true" });
  }),
);

it.live(
  "shows only what Lumkin is doing while it works, then the answer, unless steps are shown",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ThreadView, props);
      const quiet = {
        ...thread,
        showSteps: false,
        appearance: { name: null, colours: null, worn: null },
      };
      const event = <E>(data: E, id: number) => ({
        ...data,
        id: uuid(id),
        seq: id,
        threadId: uuid(1),
        createdAt: props.now,
      });
      const asking = [
        event(asked, 1),
        event(
          {
            type: "model-responded" as const,
            data: {
              api: "a",
              provider: "p",
              model: "m",
              content: [
                { type: "toolCall" as const, id: "call-1", name: "current_time", arguments: {} },
              ],
              usage,
              stopReason: "toolUse" as const,
            },
          },
          2,
        ),
        event(
          {
            type: "tool-started" as const,
            data: { toolCallId: "call-1", name: "current_time", arguments: {} },
          },
          3,
        ),
      ];
      const answered = [
        ...asking,
        event(
          {
            type: "tool-finished" as const,
            data: {
              toolCallId: "call-1",
              content: [{ type: "text" as const, text: "9:00" }],
              isError: false,
            },
          },
          4,
        ),
        event(
          {
            type: "model-responded" as const,
            data: {
              api: "a",
              provider: "p",
              model: "m",
              content: [{ type: "text" as const, text: "It's nine." }],
              usage,
              stopReason: "stop" as const,
            },
          },
          5,
        ),
        event({ type: "turn-finished" as const, data: { reason: "done" as const } }, 6),
      ];
      const working = HtmlLocator.role("button", { name: "Checking the time" });

      scene
        .expectMount(PastedFiles())
        .loaded("thread", { ...quiet, events: asking })
        .expectMount(FollowLatest({ sent: null, unread: null }))
        .expect(working)
        .toHaveCount(1)
        .loaded("thread", { ...quiet, events: answered })
        .expect(Locator.text("It's nine."))
        .toHaveCount(1)
        .expect(Locator.text("Checked the time"))
        .toBeAbsent()
        .loaded("thread", { ...thread, events: answered })
        .expect(Locator.text("Checked the time"))
        .toHaveCount(1);
    }),
);

it.live(
  "shows a thought under its heading, opens it to its words, and can't open one with none",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ThreadView, props);
      const thinking = (thinking: string) => ({ type: "thinking" as const, thinking });
      const searching = HtmlLocator.role("button", { name: "Searching for concert listings" });
      const words = Locator.text("I'll look up this week.");

      scene
        .expectMount(PastedFiles())
        .loaded("thread", {
          ...thread,
          events: [
            { ...asked, id: uuid(1), seq: 1, threadId: uuid(1), createdAt: props.now },
            {
              type: "model-responded" as const,
              data: {
                api: "a",
                provider: "p",
                model: "m",
                content: [
                  thinking("**Searching for concert listings**\n\nI'll look up this week."),
                  thinking("**Picking venues**"),
                  thinking(""),
                  { type: "text" as const, text: "Here's what's on." },
                ],
                usage,
                stopReason: "stop" as const,
              },
              id: uuid(2),
              seq: 2,
              threadId: uuid(1),
              createdAt: props.now,
            },
          ],
        })
        .expectMount(FollowLatest({ sent: null, unread: null }))
        .click(HtmlLocator.role("button", { name: "Thought it over" }))
        .expect(words)
        .toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Picking venues" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "Thought" }))
        .toBeAbsent()
        .click(searching)
        .expect(searching)
        .toHaveAttributes({ "aria-expanded": "true" })
        .expect(words)
        .toHaveCount(1);
    }),
);

const box = HtmlLocator.role("textbox", { name: "Write to Lumkin" });
const send = HtmlLocator.role("button", { name: "Send" });
const empty = {
  events: [],
  waiting: [],
  asks: [],
  held: [],
  parent: null,
  earlier: null,
  readUpTo: null,
  threads: [],
  connections: [{ kind: "model" as const, provider: "chatgpt_plan" as const, refused: false }],
  showSteps: true,
  appearance: { name: null, colours: null, worn: null },
  connected: true,
  browser: null,
  newSignIns: [],
  release: null,
  updatedTo: null,
};

it.live("sends with Enter, and puts a message that didn't send back in the box", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(send)
      .toBeDisabled()
      .type(box, "  Book the train  ")
      .keydown(box, "Enter")
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "Book the train",
          files: [],
          again: null,
        }),
      )
      .expect(box)
      .toHaveValue("")
      .expect(Locator.text("Book the train"))
      .toHaveCount(1)
      .resolve(
        SendMessage,
        ThreadViewMessage.FailedSendMessage({
          key: "sent-1",
          text: "Book the train",
          idempotencyKey: uuid(9),
        }),
      )
      .expect(Locator.text("Book the train"))
      .toBeAbsent()
      .expect(box)
      .toHaveValue("Book the train")
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't send. Check your connection, and try again.");
  }),
);

const refusing = {
  ...empty,
  events: [
    {
      ...asked,
      data: {
        ...asked.data,
        content: [
          { type: "text" as const, text: "Book the train" },
          {
            type: "file" as const,
            hash: "a".repeat(64),
            name: "route.pdf",
            mediaType: "application/pdf",
            size: 10,
          },
        ],
      },
    },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [],
        usage,
        stopReason: "error" as const,
        error: { message: "No.", reason: "ContentPolicyError", provider: "chatgpt_plan" as const },
      },
    },
    { type: "turn-finished" as const, data: { reason: "failed" as const } },
  ].map((event, index) => ({
    ...event,
    id: uuid(index + 10),
    seq: index + 1,
    threadId: uuid(1),
    createdAt: props.now,
  })),
};

it.live("puts a refused message and its files back in the box, above what's typed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const edit = HtmlLocator.role("button", { name: "Edit message" });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", refusing)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .type(box, "By Friday")
      .click(edit)
      .expect(box)
      .toHaveValue("Book the train\n\nBy Friday")
      .expect(edit)
      .toBeAbsent()
      .expectExact(HtmlCommand.focus(writing, () => Component.noop))
      .resolve(HtmlCommand.Focus, { found: true })
      .type(box, "Find a train")
      .keydown(box, "Enter")
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "Find a train",
          files: [
            {
              type: "file",
              hash: "a".repeat(64),
              name: "route.pdf",
              mediaType: "application/pdf",
              size: 10,
            },
          ],
          again: null,
        }),
      )
      .resolve(
        SendMessage,
        ThreadViewMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: uuid(20),
          time: props.now,
        }),
      );
  }),
);

it.live("greets only in main, and sends and stops in the thread it shows", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, thread: uuid(3) });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .loaded("main", empty)
      .expect(HtmlLocator.role("heading"))
      .toBeAbsent()
      .type(HtmlLocator.role("textbox", { name: "Reply in thread" }), "Book the 9:00")
      .keydown(HtmlLocator.role("textbox", { name: "Reply in thread" }), "Enter")
      .expectExact(
        SendMessage.make({
          thread: uuid(3),
          key: "sent-1",
          text: "Book the 9:00",
          files: [],
          again: null,
        }),
      )
      .resolve(
        SendMessage,
        ThreadViewMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: uuid(1),
          time: props.now,
        }),
      )
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .click(HtmlLocator.role("button", { name: "Stop" }))
      .expectExact(StopTurn.make({ thread: uuid(3) }))
      .resolve(StopTurn, ThreadViewMessage.FinishedStop({ stopped: true }));
  }),
);

const kyoto = {
  ...empty,
  events: [
    {
      type: "input" as const,
      data: {
        queueId: uuid(1),
        authorId: uuid(1),
        receivedAt: props.now,
        content: [{ type: "text" as const, text: "Plan Kyoto." }],
      },
      id: uuid(1),
      seq: 1,
      threadId: uuid(1),
      createdAt: props.now,
    },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [{ type: "text" as const, text: "Where would you like to start?" }],
        usage,
        stopReason: "stop" as const,
      },
      id: uuid(2),
      seq: 2,
      threadId: uuid(1),
      createdAt: props.now,
    },
    {
      type: "turn-finished" as const,
      data: { reason: "done" as const },
      id: uuid(3),
      seq: 3,
      threadId: uuid(1),
      createdAt: props.now,
    },
  ],
  threads: [
    {
      id: uuid(2),
      parentEventId: uuid(1),
      replies: 2,
      latest: "Booked **two nights**:\n\n- Shiraume",
      working: false,
      unread: false,
      asking: false,
    },
    {
      id: uuid(3),
      parentEventId: uuid(2),
      replies: 1,
      latest: "Gardens.",
      working: true,
      unread: false,
      asking: false,
    },
  ],
};

it.live("says under a message what its thread has, in plain words, and opens it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, open: uuid(2) });
    const booked = HtmlLocator.role("button", {
      name: "2 replies. Latest: Booked two nights: Shiraume",
    });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", kyoto)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(booked)
      .toHaveAttribute("class", "thread-line reach current")
      .expect(Locator.text("Booked two nights: Shiraume"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("button", { name: "1 reply. Lumkin is replying" }))
      .toHaveCount(1)
      .click(booked)
      .emitted(ThreadViewEvents.OpenedThread({ id: uuid(2) }));
  }),
);

it.live("cuts a long latest reply short in plain words, without its markdown", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const gardens = "Gardens ".repeat(30).trim();

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...kyoto,
        threads: [
          {
            id: uuid(2),
            parentEventId: uuid(1),
            replies: 1,
            latest: `**${gardens}**`,
            working: false,
            unread: false,
            asking: false,
          },
        ],
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(Locator.text(`${gardens.slice(0, 199)}…`))
      .toHaveCount(1);
  }),
);

it.live("folds each long message of yours by itself, and none of Lumkin's", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const long = (words: string) => `${words}. `.repeat(80).trim();
    const said = (id: number, words: string) => ({
      ...asked,
      data: {
        ...asked.data,
        queueId: uuid(id),
        content: [{ type: "text" as const, text: long(words) }],
      },
      id: uuid(id),
      seq: id,
      threadId: uuid(1),
      createdAt: props.now,
    });
    const answered = {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [{ type: "text" as const, text: long("Noted") }],
        usage,
        stopReason: "stop" as const,
      },
      id: uuid(3),
      seq: 3,
      threadId: uuid(1),
      createdAt: props.now,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...thread, events: [said(1, "Pack"), said(2, "Cook"), answered] })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .check(() =>
        expect(Scene.children(scene.view, LongWords).map(({ props }) => props)).toEqual([
          { words: long("Pack") },
          { words: long("Cook") },
        ]),
      );
  }),
);

it.live("starts a thread with the message it's on and how many replies follow", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, thread: uuid(3) });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...empty, parent: kyoto.events[1] ?? null })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .loaded("main", kyoto)
      .expect(Locator.text("Where would you like to start?"))
      .toHaveCount(1)
      .expect(Locator.text("1 reply"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("textbox", { name: "Reply in thread" }))
      .toHaveCount(1);
  }),
);

it.live("marks a thread's line while it has answers not yet read, unless it's the one open", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, open: uuid(2) });
    const unread = (thread: (typeof kyoto.threads)[number]) => ({
      ...thread,
      unread: true,
      asking: false,
    });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...kyoto, threads: kyoto.threads.map(unread) })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(HtmlLocator.role("button", { name: "New replies. 1 reply. Lumkin is replying" }))
      .toHaveAttribute("class", "thread-line reach unread")
      .expect(
        HtmlLocator.role("button", { name: "2 replies. Latest: Booked two nights: Shiraume" }),
      )
      .toHaveAttribute("class", "thread-line reach current");
  }),
);

it.live("marks a thread's line while a card in it waits for the owner, unless it's open", () =>
  Effect.gen(function* () {
    const asking = (thread: (typeof kyoto.threads)[number]) => ({
      ...thread,
      asking: thread.id === uuid(3),
    });
    const waiting = HtmlLocator.role("button", { name: "1 reply. Waiting for you" });

    const closed = yield* HtmlScene.make(ThreadView, props);
    closed
      .expectMount(PastedFiles())
      .loaded("thread", { ...kyoto, threads: kyoto.threads.map(asking) })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(waiting)
      .toHaveAttribute("class", "thread-line reach unread")
      .expect(waiting)
      .toHaveAttribute("title", "Lumkin is waiting for your answer in this thread")
      .expect(Locator.text("Waiting for you"))
      .toHaveCount(1);

    const open = yield* HtmlScene.make(ThreadView, { ...props, open: uuid(3) });
    open
      .expectMount(PastedFiles())
      .loaded("thread", { ...kyoto, threads: kyoto.threads.map(asking) })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(waiting)
      .toHaveAttribute("class", "thread-line reach current");
  }),
);

const gardens = {
  ...empty,
  parent: kyoto.events[1] ?? null,
  earlier: null,
  readUpTo: 10,
  events: [
    {
      type: "input" as const,
      data: {
        queueId: uuid(3),
        authorId: uuid(1),
        receivedAt: props.now,
        content: [{ type: "text" as const, text: "Gardens?" }],
      },
      id: uuid(10),
      seq: 10,
      threadId: uuid(3),
      createdAt: props.now,
    },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [{ type: "text" as const, text: "Ōhara, early." }],
        usage,
        stopReason: "stop" as const,
      },
      id: uuid(11),
      seq: 11,
      threadId: uuid(3),
      createdAt: props.now,
    },
    {
      type: "turn-finished" as const,
      data: { reason: "done" as const },
      id: uuid(12),
      seq: 12,
      threadId: uuid(3),
      createdAt: props.now,
    },
  ],
};

it.live("reads the main thread too, without a line above what's new", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, showing: 1 });
    const loaded = { ...gardens, parent: null };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", loaded)
      .expectExact(MarkRead.make({ thread: "main", upTo: 12 }))
      .resolve(MarkRead, undefined)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(Locator.text("New"))
      .toHaveCount(0)
      .loaded("thread", { ...loaded, readUpTo: 12 });
  }),
);

it.live("reads a thread as far as it shows, and opens at what's new since it was last read", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, thread: uuid(3), showing: 1 });
    const later = {
      ...gardens,
      readUpTo: 12,
      events: [
        ...gardens.events,
        {
          type: "turn-finished" as const,
          data: { reason: "done" as const },
          id: uuid(13),
          seq: 13,
          threadId: uuid(3),
          createdAt: props.now,
        },
      ],
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", gardens)
      .expectExact(MarkRead.make({ thread: uuid(3), upTo: 12 }))
      .resolve(MarkRead, undefined)
      .expectMount(FollowLatest({ sent: null, unread: `said-${uuid(11)}-1` }))
      .loaded("main", kyoto)
      .expect(Locator.text("New"))
      .toHaveCount(1)
      .loaded("thread", { ...gardens, readUpTo: 12 })
      .expect(Locator.text("New"))
      .toHaveCount(1)
      .visibility(false)
      .loaded("thread", later)
      .visibility(true)
      .expectExact(MarkRead.make({ thread: uuid(3), upTo: 13 }))
      .resolve(MarkRead, undefined);
  }),
);

const itamiReply = {
  type: "model-responded" as const,
  data: {
    api: "a",
    provider: "p",
    model: "m",
    content: [{ type: "text" as const, text: "Fly into [Itami](https://example.com/itami)." }],
    usage,
    stopReason: "stop" as const,
  },
  id: uuid(5),
  seq: 5,
  threadId: uuid(1),
  createdAt: props.now,
};
const itami = {
  ...kyoto,
  events: [
    ...kyoto.events,
    {
      type: "input" as const,
      data: {
        queueId: uuid(2),
        authorId: uuid(1),
        receivedAt: props.now,
        content: [{ type: "text" as const, text: "Fly?" }],
      },
      id: uuid(4),
      seq: 4,
      threadId: uuid(1),
      createdAt: props.now,
    },
    itamiReply,
    {
      type: "turn-finished" as const,
      data: { reason: "done" as const },
      id: uuid(6),
      seq: 6,
      threadId: uuid(1),
      createdAt: props.now,
    },
  ],
};
const tap = {
  button: 0,
  x: 0,
  y: 0,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  pointerId: 1,
  pointerType: "touch",
};
it.live(
  "opens a reply's thread with a tap, or one to start, but leaves its links to themselves",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ThreadView, props);

      scene
        .expectMount(PastedFiles())
        .loaded("thread", itami)
        .expectMount(FollowLatest({ sent: null, unread: null }))
        .fire(Locator.text("Where would you like to start?"), "click", tap)
        .emitted(ThreadViewEvents.OpenedThread({ id: uuid(3) }))
        .fire(Locator.text("Fly into "), "click", tap)
        .emitted(ThreadViewEvents.OpenedReply({ eventId: uuid(5) }))
        .fire(Locator.text("Fly into "), "click", { ...tap, pointerType: "mouse" })
        .expectIgnored()
        .fire(HtmlLocator.role("link", { name: "Itami" }), "click", tap)
        .expectIgnored()
        .click(HtmlLocator.role("button", { name: "Reply in thread" }))
        .emitted(ThreadViewEvents.OpenedReply({ eventId: uuid(5) }));
    }),
);

it.live("starts a thread on the reply it's opened on with the first message, and says so", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, thread: null, on: uuid(5) });
    const replyBox = HtmlLocator.role("textbox", { name: "Reply in thread" });

    scene
      .expectMount(PastedFiles())
      .loaded("main", itami)
      .loaded("message", itamiReply)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(Locator.text("Itami"))
      .toHaveCount(1)
      .type(replyBox, "Book it")
      .keydown(replyBox, "Enter")
      .expectExact(
        SendMessage.make({
          thread: { on: uuid(5) },
          key: "sent-1",
          text: "Book it",
          files: [],
          again: null,
        }),
      )
      .resolve(
        SendMessage,
        ThreadViewMessage.StartedThread({
          key: "sent-1",
          queueId: uuid(9),
          time: props.now,
          id: uuid(4),
        }),
      )
      .emitted(ThreadViewEvents.StartedThread({ id: uuid(4) }))
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .expect(Locator.text("Book it"))
      .toHaveCount(1);
  }),
);

const picture = new File(["dusk"], "dusk.jpg", { type: "image/jpeg" });
const notes = new File(["eggs"], "notes.txt", { type: "text/plain" });
const attach = HtmlLocator.label("Attach files");
const thumbnail = HtmlLocator.role("img", { name: "dusk.jpg" });
const uploadPicture = UploadFile.make({ key: "file-1", file: picture });
const uploadNotes = UploadFile.make({ key: "file-2", file: notes });
const sentPicture = {
  type: "file" as const,
  hash: "h1",
  name: "dusk.jpg",
  mediaType: "image/jpeg",
  size: 4,
};
const sentNotes = {
  type: "file" as const,
  hash: "h2",
  name: "notes.txt",
  mediaType: "text/plain",
  size: 4,
};

it.live("uploads files as they're attached, and sends them with what's written", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .change(attach, { files: [picture, notes] })
      .expectExact(uploadPicture, uploadNotes)
      .next(uploadPicture, ThreadViewMessage.ShowedPreview({ key: "file-1", url: "blob:dusk" }))
      .expect(thumbnail)
      .toHaveAttributes({ src: "blob:dusk" })
      .next(uploadPicture, ThreadViewMessage.UploadProgressed({ key: "file-1", progress: 0.5 }))
      .expect(HtmlLocator.role("progressbar", { name: "Uploading dusk.jpg" }))
      .toHaveCount(1)
      .type(box, "Which is better?")
      .expect(send)
      .toBeDisabled()
      .next(uploadPicture, ThreadViewMessage.Uploaded({ key: "file-1", hash: "h1" }))
      .end(uploadPicture)
      .expect(thumbnail)
      .toHaveAttributes({ src: "/files/h1" })
      .next(uploadNotes, ThreadViewMessage.Uploaded({ key: "file-2", hash: "h2" }))
      .end(uploadNotes)
      .expect(HtmlLocator.role("progressbar"))
      .toHaveCount(0)
      .click(send)
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "Which is better?",
          files: [sentPicture, sentNotes],
          again: null,
        }),
      )
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .expect(HtmlLocator.role("link", { name: "Open dusk.jpg" }))
      .toHaveAttributes({ href: "/files/h1" })
      .expect(HtmlLocator.role("button", { name: "Remove dusk.jpg" }))
      .toHaveCount(0)
      .resolve(
        SendMessage,
        ThreadViewMessage.FailedSendMessage({
          key: "sent-1",
          text: "Which is better?",
          idempotencyKey: uuid(9),
        }),
      )
      .expect(HtmlLocator.role("button", { name: "Remove dusk.jpg" }))
      .toHaveCount(1)
      .expect(HtmlLocator.role("button", { name: "Remove notes.txt" }))
      .toHaveCount(1)
      .expect(send)
      .toBeDisabled(false);
  }),
);

it.live("sends a message again as the same one, until it's changed or cleared", () =>
  Effect.gen(function* () {
    const sending = (key: string, text: string, again: string | null) =>
      SendMessage.make({ thread: "main", key, text, files: [], again });
    const failing = (key: string, text: string, idempotencyKey: string) =>
      ThreadViewMessage.FailedSendMessage({ key, text, idempotencyKey });
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .type(box, "Book it")
      .keydown(box, "Enter")
      .expectExact(sending("sent-1", "Book it", null))
      .resolve(SendMessage, failing("sent-1", "Book it", uuid(9)))
      .keydown(box, "Enter")
      .expectExact(sending("sent-2", "Book it", uuid(9)))
      .resolve(SendMessage, failing("sent-2", "Book it", uuid(9)))
      .type(box, "Book it now")
      .keydown(box, "Enter")
      .expectExact(sending("sent-3", "Book it now", null))
      .resolve(SendMessage, failing("sent-3", "Book it now", uuid(8)))
      .type(box, "")
      .type(box, "Book it now")
      .keydown(box, "Enter")
      .expectExact(sending("sent-4", "Book it now", null))
      .resolve(SendMessage, failing("sent-4", "Book it now", uuid(7)));
  }),
);

it.live("says a file from a chat app is on its way", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const file = {
      type: "file" as const,
      mediaType: "application/pdf",
      name: "route.pdf",
      awaited: true as const,
      origin: { source: "telegram", ref: { chat: 42, message: 14, file: "route" } },
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        waiting: [{ id: uuid(1), content: [file], createdAt: props.now }],
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .expect(Locator.text("PDF · downloading…"))
      .toHaveCount(1);
  }),
);

it.live("sends an attached video with its shape", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const film = new File(["film"], "walk.mp4", { type: "video/mp4" });
    const uploadFilm = UploadFile.make({ key: "file-1", file: film });
    const dimensions = { width: 1080, height: 1920 };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .change(attach, { files: [film] })
      .expectExact(uploadFilm)
      .next(uploadFilm, ThreadViewMessage.Uploaded({ key: "file-1", hash: "h1", dimensions }))
      .end(uploadFilm)
      .click(send)
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "",
          files: [
            {
              type: "file",
              hash: "h1",
              name: "walk.mp4",
              mediaType: "video/mp4",
              size: 4,
              dimensions,
            },
          ],
          again: null,
        }),
      )
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .resolve(
        SendMessage,
        ThreadViewMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: uuid(2),
          time: props.now,
        }),
      );
  }),
);

it.live("shows the same video or audio each time it's sent", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const files = ["video/mp4", "audio/ogg"].map((mediaType) => ({
      type: "file" as const,
      hash: mediaType,
      mediaType,
      size: 11,
      seconds: 5,
    }));
    const sent = (seq: number) => ({
      id: uuid(500 + seq),
      seq: 500 + seq,
      threadId: "main",
      createdAt: props.now,
      type: "input" as const,
      data: {
        queueId: uuid(600 + seq),
        authorId: uuid(1),
        receivedAt: props.now,
        content: [...files, ...files],
      },
    });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...thread, events: [sent(1), sent(2)] })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .expect(Locator.attr("class", "sent-files"))
      .toHaveCount(2);
  }),
);

it.live("sends files alone, dropped anywhere on the page", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const dropped = UploadFile.make({ key: "file-1", file: notes });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .fire(box, "dragenter")
      .expect(Locator.text("Drop files to attach them"))
      .toHaveCount(1)
      .drop(box, { files: [notes] })
      .expectExact(dropped)
      .expect(Locator.text("Drop files to attach them"))
      .toBeAbsent()
      .next(dropped, ThreadViewMessage.Uploaded({ key: "file-1", hash: "h2" }))
      .end(dropped)
      .click(send)
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "",
          files: [{ ...sentNotes }],
          again: null,
        }),
      )
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .expect(HtmlLocator.role("link", { name: "Download notes.txt" }))
      .toHaveAttributes({ href: "/files/h2?name=notes.txt", download: "notes.txt" })
      .resolve(
        SendMessage,
        ThreadViewMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: uuid(1),
          time: props.now,
        }),
      )
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }));
  }),
);

it.live("attaches files pasted into the message box", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .mounted(PastedFiles, [picture])
      .expectExact(uploadPicture)
      .next(uploadPicture, ThreadViewMessage.Uploaded({ key: "file-1", hash: "h1" }))
      .end(uploadPicture)
      .expect(thumbnail)
      .toHaveAttributes({ src: "/files/h1" });
  }),
);

it.live("stops an upload when its file is removed, and won't send with a file that failed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .change(attach, { files: [picture, notes] })
      .expectExact(uploadPicture, uploadNotes)
      .click(HtmlLocator.role("button", { name: "Remove dusk.jpg" }))
      .expectExact(uploadNotes)
      .expect(thumbnail)
      .toHaveCount(0)
      .next(
        uploadNotes,
        ThreadViewMessage.FailedUpload({ key: "file-2", failure: "Too large: at most 1 GB" }),
      )
      .end(uploadNotes)
      .expect(Locator.text("Too large: at most 1 GB"))
      .toHaveCount(1)
      .type(box, "Here it is")
      .expect(send)
      .toBeDisabled()
      .click(HtmlLocator.role("button", { name: "Remove notes.txt" }))
      .expect(send)
      .toBeDisabled(false);
  }),
);

it.live("starts a new line with Enter on a phone, and sends with the button", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, { ...props, enterSends: false });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .type(box, "Book the train")
      .keydown(box, "Enter")
      .expectIgnored()
      .expect(box)
      .toHaveValue("Book the train")
      .click(send)
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "Book the train",
          files: [],
          again: null,
        }),
      )
      .resolve(
        SendMessage,
        ThreadViewMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: uuid(1),
          time: props.now,
        }),
      );
  }),
);

const jump = HtmlLocator.role("button", { name: "Jump to latest" });

const said = Locator.text("What's in my notes?");

it.live("shows a message at the top as it's sent, once, and jumps back to the latest", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const sent = {
      events: [],
      waiting: [{ id: uuid(1), content: asked.data.content, createdAt: props.now }],
      asks: [],
      held: [],
      parent: null,
      earlier: null,
      readUpTo: null,
      threads: [],
      connections: [{ kind: "model" as const, provider: "chatgpt_plan" as const, refused: false }],
      showSteps: true,
      appearance: { name: null, colours: null, worn: null },
      connected: true,
      browser: null,
      newSignIns: [],
      release: null,
      updatedTo: null,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .type(box, "What's in my notes?")
      .click(send)
      .expectExact(
        SendMessage.make({
          thread: "main",
          key: "sent-1",
          text: "What's in my notes?",
          files: [],
          again: null,
        }),
      )
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .expect(said)
      .toHaveCount(1)
      .loaded("thread", sent)
      .expectMount(Counting())
      .expect(said)
      .toHaveCount(1)
      .resolve(
        SendMessage,
        ThreadViewMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: uuid(1),
          time: props.now,
        }),
      )
      .expect(said)
      .toHaveCount(1)
      .expectMount(FollowLatest({ sent: "sent-1", unread: null }))
      .expect(jump)
      .toHaveCount(0)
      .mounted(FollowLatest, false)
      .expect(jump)
      .toHaveCount(1)
      .click(jump)
      .expectExact(
        HtmlCommand.scrollIntoView(latest, () => Component.noop, {
          block: "end",
          behavior: "smooth",
        }),
      )
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
  }),
);

const stop = HtmlLocator.role("button", { name: "Stop" });

const stopped = {
  ...thread,
  events: [
    ...thread.events,
    {
      type: "turn-finished" as const,
      data: { reason: "stopped" as const },
      id: uuid(4),
      seq: 4,
      threadId: uuid(1),
      createdAt: props.now,
    },
  ],
};

it.live("turns Send into Stop while Lumkin works and nothing is written, and stops it once", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", thread)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .expect(Locator.text("Thinking"))
      .toHaveCount(1)
      .mounted(Counting, 5)
      .expect(Locator.text("Thinking · 5s"))
      .toHaveCount(1)
      .expect(send)
      .toBeAbsent()
      .type(box, "Also")
      .expect(stop)
      .toBeAbsent()
      .expect(send)
      .toHaveCount(1)
      .type(box, "")
      .click(stop)
      .expectExact(StopTurn.make({ thread: "main" }))
      .keepPending(StopTurn)
      .click(stop)
      .expectExact(StopTurn.make({ thread: "main" }))
      .resolve(StopTurn, ThreadViewMessage.FinishedStop({ stopped: false }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't stop Lumkin. Check your connection, and try again.")
      .click(stop)
      .expectExact(StopTurn.make({ thread: "main" }))
      .resolve(StopTurn, ThreadViewMessage.FinishedStop({ stopped: true }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .loaded("thread", stopped)
      .expect(Locator.text("Stopped."))
      .toHaveCount(1)
      .expect(stop)
      .toBeAbsent()
      .expect(send)
      .toBeDisabled();
  }),
);

const heading = HtmlLocator.role("heading");

it.live("keeps the message box closed until a model is connected", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const waits = {
      ...empty,
      events: [{ ...asked, id: uuid(1), seq: 1, threadId: uuid(1), createdAt: props.now }],
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...waits,
        parent: null,
        earlier: null,
        readUpTo: null,
        threads: [],
        connections: [],
        showSteps: true,
        appearance: { name: null, colours: null, worn: null },
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(box)
      .toBeDisabled()
      .expect(box)
      .toHaveAttributes({ placeholder: "Connect a provider to start" })
      .expect(send)
      .toBeDisabled()
      .expect(Locator.text("Thinking"))
      .toBeAbsent()
      .mounted(PastedFiles, [picture])
      .loaded("thread", waits)
      .expectMount(Counting())
      .expect(box)
      .toBeDisabled(false)
      .expect(Locator.text("Thinking"))
      .toHaveCount(1)
      .expect(stop)
      .toHaveCount(1);
  }),
);

it.live("welcomes the owner once the card says the model is connected, then lets the card go", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        parent: null,
        earlier: null,
        readUpTo: null,
        threads: [],
        connections: [],
        showSteps: true,
        appearance: { name: null, colours: null, worn: null },
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(heading)
      .toHaveText("Hi, I'm Lumkin.")
      .childEmit(ModelCard, "providers", ModelCardEvents.Connected())
      .loaded("thread", empty)
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Hi, I'm Lumkin.")
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Good morning.")
      .childEmit(ModelCard, "providers", ModelCardEvents.Left())
      .expect(heading)
      .toHaveText("Good morning.");
  }),
);

it.live("shows what Lumkin wrote first once the welcome is over", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const first = Locator.text("What's been on your mind lately?");

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...empty, connections: [] })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .childEmit(ModelCard, "providers", ModelCardEvents.Connected())
      .loaded("thread", {
        ...empty,
        events: [
          {
            type: "sent",
            data: { content: [{ type: "text", text: "What's been on your mind lately?" }] },
            id: uuid(1),
            seq: 1,
            threadId: uuid(1),
            createdAt: props.now,
          },
        ],
      })
      .expect(heading)
      .toHaveText("Hi, I'm Lumkin.")
      .expect(first)
      .toHaveCount(0)
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .expect(first)
      .toHaveCount(0)
      .childEmit(ModelCard, "providers", ModelCardEvents.Left())
      .expect(heading)
      .toHaveCount(0)
      .expect(first)
      .toHaveCount(1)
      .expect(Locator.text("Reminder"))
      .toHaveCount(0);
  }),
);

const failedWith = (
  error: typeof ModelFailure.Type,
  api = "claude-code",
  provider = "anthropic",
) => ({
  ...empty,
  events: [
    { ...asked, id: uuid(1), seq: 1, threadId: uuid(1), createdAt: props.now },
    {
      type: "model-responded" as const,
      data: { api, provider, model: "m", content: [], usage, stopReason: "error" as const, error },
      id: uuid(2),
      seq: 2,
      threadId: uuid(1),
      createdAt: props.now,
    },
    {
      type: "turn-finished" as const,
      data: { reason: "failed" as const },
      id: uuid(3),
      seq: 3,
      threadId: uuid(1),
      createdAt: props.now,
    },
  ],
});

const hour = 3_600_000;
const clockAt = (hours: number) =>
  DateTime.formatUtc(DateTime.makeUnsafe(Date.UTC(2026, 11, 1, hours)), {
    hour: "numeric",
    minute: "2-digit",
  });
const friday = DateTime.formatUtc(DateTime.makeUnsafe(Date.UTC(2026, 11, 4)), { weekday: "long" });

it.live("says when the Claude plan's limit resets, in the owner's time", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const limit = {
      message: "",
      reason: "QuotaExhaustedError",
      provider: "claude_plan" as const,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith({ ...limit, resetAt: props.now + 7 * hour }))
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(Locator.text("You've reached your Claude plan's usage limit.", { exact: false }))
      .toHaveCount(1)
      .expect(Locator.text(`It resets at ${clockAt(15)}.`, { exact: false }))
      .toHaveCount(1)
      .loaded("thread", failedWith({ ...limit, resetAt: props.now + 3 * 24 * hour }))
      .expect(Locator.text(`It resets on ${friday} at ${clockAt(8)}.`, { exact: false }))
      .toHaveCount(1);
  }),
);

it.live("says which reminder didn't finish and why, without asking for a message", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const error = {
      message: "",
      reason: "QuotaExhaustedError",
      provider: "claude_plan" as const,
      resetAt: props.now + 7 * hour,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        events: [
          {
            type: "run-failed" as const,
            data: { automationId: uuid(1), name: "Bins reminder", runThreadId: uuid(9), error },
            id: uuid(1),
            seq: 1,
            threadId: uuid(1),
            createdAt: props.now,
          },
        ],
      })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(
        Locator.text(
          `Bins reminder didn't finish. You've reached your Claude plan's usage limit. It resets at ${clockAt(15)}.`,
          { exact: false },
        ),
      )
      .toHaveCount(1)
      .expect(Locator.text("Send a message", { exact: false }))
      .toHaveCount(0);
  }),
);

it.live("words a failure by how the owner pays for the model", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const limit = {
      message: "",
      reason: "QuotaExhaustedError",
      provider: "chatgpt_plan" as const,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith(limit, "openai-responses", "openai"))
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(
        Locator.text(
          "You've reached your ChatGPT plan's usage limit. Send a message once it resets to carry on.",
          { exact: false },
        ),
      )
      .toHaveCount(1);
  }),
);

const reconnect = HtmlLocator.role("button", { name: "Reconnect" });

it.live("leads back to Claude Code's sign-in when the plan's sign-in has lapsed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const lapsed = {
      message: "Claude Code here isn't signed in to the Claude plan any more.",
      reason: "AuthenticationError",
      provider: "claude_plan" as const,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith(lapsed))
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(
        Locator.text("Lumkin isn't signed in to your Claude plan any more.", { exact: false }),
      )
      .toHaveCount(1)
      .click(reconnect)
      .childEmit(ModelCard, "claude", ModelCardEvents.Connected())
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .childEmit(ModelCard, "claude", ModelCardEvents.Left());
  }),
);

it.live("offers to connect again when another provider turns Lumkin down", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const refused = {
      message: "InvalidKey",
      reason: "AuthenticationError",
      provider: "openai_api" as const,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith(refused, "openai-responses", "openai"))
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(Locator.text("OpenAI didn't accept Lumkin's connection.", { exact: false }))
      .toHaveCount(1)
      .click(reconnect)
      .childEmit(ModelCard, "providers", ModelCardEvents.Connected())
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ThreadViewMessage.WaitedToWelcome())
      .childEmit(ModelCard, "providers", ModelCardEvents.Left());
  }),
);

it.live("shows the provider's own words for a failure Lumkin has none for", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const message = "Invalid request. The model `gpt-0` does not exist.";

    scene
      .expectMount(PastedFiles())
      .loaded(
        "thread",
        failedWith(
          {
            message,
            reason: "InvalidRequestError",
            provider: "openai_api",
          },
          "openai-responses",
          "openai",
        ),
      )
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(Locator.text("OpenAI couldn't answer this.", { exact: false }))
      .toHaveCount(1)
      .expect(Locator.text(message))
      .toHaveCount(1);
  }),
);

const searching = {
  type: "toolCall" as const,
  id: "call-search",
  name: "web__search",
  arguments: { objective: "Kyoto concerts this weekend", queries: ["Kyoto Concert Hall"] },
};

const logged = <E extends object>(id: number, event: E) => ({
  ...event,
  id: uuid(id),
  seq: id,
  threadId: uuid(1),
  createdAt: props.now,
});

const finished = (id: number) =>
  logged(id, { type: "turn-finished" as const, data: { reason: "done" as const } });

const waitingToSearch = {
  ...empty,
  asks: [{ id: uuid(7), toolCallId: "call-search", kind: "search" as const }],
  events: [
    logged(1, asked),
    logged(2, {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [searching],
        usage,
        stopReason: "toolUse" as const,
      },
    }),
    logged(3, {
      type: "tool-started" as const,
      data: { toolCallId: "call-search", name: "web__search", arguments: searching.arguments },
    }),
    logged(4, {
      type: "tool-finished" as const,
      data: {
        toolCallId: "call-search",
        content: [{ type: "text" as const, text: "Showed the owner a card." }],
        isError: false,
        asked: true,
      },
    }),
    finished(5),
  ],
};

const searchConnected = {
  ...waitingToSearch,
  asks: [],
  events: [
    ...waitingToSearch.events,
    logged(6, {
      type: "answered" as const,
      data: {
        toolCallId: "call-search",
        answer: "connected" as const,
        connected: { kind: "search" as const },
      },
    }),
    finished(7),
  ],
};

const searchDeclined = {
  ...waitingToSearch,
  asks: [],
  events: [
    ...waitingToSearch.events,
    logged(6, {
      type: "answered" as const,
      data: { toolCallId: "call-search", answer: "declined" as const },
    }),
    finished(7),
  ],
};

const pinnedSearch = HtmlLocator.role("button", { name: "Get more web searches" });
const connectedWords = Locator.inside(HtmlLocator.role("main"), Locator.text("Connected Parallel"));

const arrived = {
  id: uuid(70),
  device: { app: "chrome" as const, system: "windows" as const },
  signedInAt: props.now,
};
const newSignIn = HtmlLocator.role("button", { name: "New sign-in: Chrome on Windows" });

it.live("asks about a new sign-in above the message box, until it's answered", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...searchConnected, newSignIns: [arrived] })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(newSignIn)
      .toHaveAttribute("aria-expanded", "false")
      .click(newSignIn)
      .expect(newSignIn)
      .toHaveAttribute("aria-expanded", "true")
      .loaded("thread", searchConnected)
      .expect(newSignIn)
      .toBeAbsent();
  }),
);

const newRelease = {
  version: "0.29.0",
  running: "0.28.0",
  news: ["Hold the microphone to talk"],
  step: "ready" as const,
};

it.live("offers a new release above the message box, and says so once it's in", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const offered = HtmlLocator.role("button", { name: "Update Lumkin?" });
    const failed = HtmlLocator.role("button", { name: "Couldn't update Lumkin" });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...searchConnected, release: newRelease })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .click(offered)
      .expect(offered)
      .toHaveAttribute("aria-expanded", "true")
      .loaded("thread", { ...searchConnected, release: { ...newRelease, step: "updating" } })
      .expect(offered)
      .toBeAbsent()
      .expect(Locator.text("Updating Lumkin"))
      .toHaveCount(1)
      .loaded("thread", { ...searchConnected, release: { ...newRelease, step: "failed" } })
      .expect(failed)
      .toHaveAttribute("aria-expanded", "true")
      .loaded("thread", { ...searchConnected, updatedTo: "0.29.0" })
      .expect(failed)
      .toBeAbsent()
      .expect(Locator.text("Updated to 0.29"))
      .toHaveCount(1);
  }),
);

it.live("pins a card above the message box, and puts a line in the thread once it's answered", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", waitingToSearch)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(pinnedSearch)
      .toHaveAttribute("aria-expanded", "false")
      .expect(
        HtmlLocator.role("button", {
          name: "Asked about searching the web for Kyoto concerts this weekend",
        }),
      )
      .toHaveCount(1)
      .expect(connectedWords)
      .toBeAbsent()
      .click(pinnedSearch)
      .expect(pinnedSearch)
      .toHaveAttribute("aria-expanded", "true")
      .loaded("thread", searchConnected)
      .expect(pinnedSearch)
      .toBeAbsent()
      .expect(connectedWords)
      .toHaveCount(2)
      .click(HtmlLocator.role("button", { name: "Connected Parallel" }))
      .expect(step("Connected Parallel"))
      .toHaveCount(1)
      .expect(send)
      .toBeDisabled();
  }),
);

const waitingForGoogle = {
  ...waitingToSearch,
  asks: [
    ...waitingToSearch.asks,
    { id: uuid(7), toolCallId: "call-google", kind: "google" as const },
  ],
};

const pinnedGoogle = HtmlLocator.role("button", { name: "Connect Google" });
const googleDrawer = HtmlLocator.role("dialog", { name: "Connect Google" });

it.live("opens a big setup in a drawer, and closes it once it's answered", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", waitingForGoogle)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expect(pinnedGoogle)
      .toHaveAttribute("aria-haspopup", "dialog")
      .expect(googleDrawer)
      .toBeAbsent()
      .click(pinnedGoogle)
      .expectMount(SlidesToFit())
      .expect(googleDrawer)
      .toHaveCount(1)
      .click(Locator.inside(googleDrawer, HtmlLocator.role("button", { name: "Close" })))
      .expect(googleDrawer)
      .toBeAbsent()
      .click(pinnedSearch)
      .expect(pinnedSearch)
      .toHaveAttribute("aria-expanded", "true")
      .click(pinnedGoogle)
      .expect(googleDrawer)
      .toHaveCount(1)
      .loaded("thread", waitingToSearch)
      .expect(googleDrawer)
      .toBeAbsent()
      .expect(pinnedGoogle)
      .toBeAbsent();
  }),
);

it.live("says the search was skipped once the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", waitingToSearch)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .click(
        HtmlLocator.role("button", {
          name: "Asked about searching the web for Kyoto concerts this weekend",
        }),
      )
      .expect(Locator.text("Searching the web for Kyoto concerts this weekend · waiting for you"))
      .toHaveCount(1)
      .loaded("thread", searchDeclined)
      .expect(Locator.text("Searching the web for Kyoto concerts this weekend · skipped"))
      .toHaveCount(1)
      .expect(pinnedSearch)
      .toBeAbsent()
      .expect(connectedWords)
      .toBeAbsent();
  }),
);

it.live("shows a refused Telegram bot above Main's message box until it's connected again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const refused = {
      ...thread,
      connections: [
        ...thread.connections,
        {
          kind: "telegram" as const,
          account: "lumkin_home_bot",
          canReconnect: true,
          refused: true,
        },
      ],
    };
    const connected = {
      ...thread,
      connections: refused.connections.map((each) => ({ ...each, refused: false })),
    };
    const disconnected = Locator.text("@lumkin_home_bot is disconnected");
    const again = HtmlLocator.role("button", { name: "Reconnect" });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", thread)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .expect(disconnected)
      .toBeAbsent()
      .loaded("thread", refused)
      .expect(disconnected)
      .toHaveCount(1)
      .click(again)
      .expect(disconnected)
      .toBeAbsent()
      .childEmit(TelegramAsk, "telegram-reconnect", TelegramAskEvents.Cancelled())
      .expect(disconnected)
      .toHaveCount(1)
      .click(again)
      .loaded("thread", thread)
      .childEmit(TelegramAsk, "telegram-reconnect", TelegramAskEvents.Cancelled())
      .expect(disconnected)
      .toBeAbsent()
      .loaded("thread", connected)
      .expect(disconnected)
      .toBeAbsent()
      .loaded("thread", {
        ...thread,
        connections: refused.connections.map((each) => ({ ...each, canReconnect: false })),
      })
      .expect(disconnected)
      .toHaveCount(1)
      .expect(again)
      .toBeAbsent()
      .loaded("thread", refused)
      .click(again)
      .loaded("thread", connected)
      .loaded("thread", refused)
      .expect(again)
      .toHaveCount(1);
  }),
);

it.live("shows each app that stopped, and keeps the one being connected again in place", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const bot = {
      kind: "telegram" as const,
      account: "lumkin_home_bot",
      canReconnect: true,
      refused: true,
    };
    const number = {
      kind: "whatsapp" as const,
      account: "+15550000001",
      canReconnect: true,
      problem: "unlinked" as const,
    };
    const telegram = Locator.text("@lumkin_home_bot is disconnected");
    const whatsapp = Locator.text("WhatsApp is disconnected");
    const having = (...connections: ReadonlyArray<typeof bot | typeof number>) => ({
      ...thread,
      connections: [...thread.connections, ...connections],
    });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", having(bot, number))
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting())
      .expect(telegram)
      .toHaveCount(1)
      .expect(whatsapp)
      .toHaveCount(1)
      .loaded("thread", having(number))
      .click(HtmlLocator.role("button", { name: "Reconnect" }))
      .expect(whatsapp)
      .toBeAbsent()
      .loaded("thread", having(bot))
      .expect(telegram)
      .toHaveCount(1)
      .childEmit(WhatsAppAsk, "whatsapp-reconnect", WhatsAppAskEvents.Cancelled())
      .expect(whatsapp)
      .toBeAbsent();
  }),
);

it.live(
  "shows a model that stopped accepting Lumkin above Main's message box, and opens its card",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ThreadView, props);
      const key = "model-disconnected-chatgpt_plan";

      scene
        .expectMount(PastedFiles())
        .loaded("thread", {
          ...thread,
          connections: thread.connections.map((each) => ({ ...each, refused: true })),
        })
        .expectMount(FollowLatest({ sent: null, unread: null }))
        .expectMount(Counting())
        .childEmit(ModelDisconnected, key, ModelDisconnectedEvents.Reconnecting())
        .childEmit(ModelCard, "providers", ModelCardEvents.Left())
        .childEmit(ModelDisconnected, key, ModelDisconnectedEvents.Reconnecting());
    }),
);

const turn = (id: number, text: string) => [
  {
    ...asked,
    data: { ...asked.data, queueId: uuid(id), content: [{ type: "text" as const, text }] },
    id: uuid(id),
    seq: id,
    threadId: uuid(1),
    createdAt: props.now,
  },
  {
    type: "turn-finished" as const,
    data: { reason: "done" as const },
    id: uuid(id + 1),
    seq: id + 1,
    threadId: uuid(1),
    createdAt: props.now,
  },
];
const long = { ...empty, earlier: 5, events: turn(5, "Book the 9:00.") };

it.live("loads earlier turns as their start comes near, until it has the first", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", long)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .mounted(NearEarlier, undefined)
      .loaded("earlier", [{ events: turn(3, "Find me flights."), earlier: 3, held: [] }])
      .expect(Locator.text("Find me flights."))
      .toHaveCount(1)
      .expect(Locator.text("Today"))
      .toHaveCount(1)
      .mounted(NearEarlier, undefined)
      .loadedMore("earlier", { events: turn(1, "Plan a trip."), earlier: null, held: [] })
      .expect(Locator.text("Plan a trip."))
      .toHaveCount(1)
      .expect(Locator.text("Book the 9:00."))
      .toHaveCount(1);
  }),
);

it.live("lets go of earlier turns once back at the latest, and loads them again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const earlier = { events: turn(3, "Find me flights."), earlier: null, held: [] };
    const follow = FollowLatest({ sent: null, unread: null });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", long)
      .mounted(follow, false)
      .mounted(NearEarlier, undefined)
      .loaded("earlier", [earlier])
      .expect(Locator.text("Find me flights."))
      .toHaveCount(1)
      .mounted(follow, true)
      .expect(Locator.text("Find me flights."))
      .toHaveCount(0)
      .expect(Locator.text("Book the 9:00."))
      .toHaveCount(1)
      .mounted(follow, false)
      .mounted(NearEarlier, undefined)
      .loaded("earlier", [earlier])
      .expect(Locator.text("Find me flights."))
      .toHaveCount(1);
  }),
);

const turns = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) =>
    turn((from + index) * 2 - 1, `Turn ${from + index}`),
  ).flat();

it.live("lets go of older turns once too many came in, but not while reading older ones", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const follow = FollowLatest({ sent: null, unread: null });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...empty, events: turns(1, 75) })
      .mounted(follow, false)
      .loaded("thread", { ...empty, events: turns(1, 76) })
      .mounted(follow, true)
      .expectExact(LetGo.make({ thread: "main" }))
      .resolve(LetGo, undefined)
      .loaded("thread", { ...empty, earlier: 53, events: turns(27, 76) })
      .expectMount(NearEarlier())
      .expect(Locator.text("Turn 26"))
      .toHaveCount(0)
      .expect(Locator.text("Turn 76"))
      .toHaveCount(1);
  }),
);

it.live("says when earlier turns didn't load, and tries again when asked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const again = HtmlLocator.role("button", { name: "Try again" });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", long)
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .mounted(NearEarlier, undefined)
      .loaded("earlier", [{ events: turn(3, "Find me flights."), earlier: 3, held: [] }])
      .mounted(NearEarlier, undefined)
      .loadMoreFailed("earlier", { _tag: "Unavailable" })
      .click(again)
      .loadedMore("earlier", { events: turn(1, "Plan a trip."), earlier: null, held: [] })
      .expect(again)
      .toBeAbsent()
      .expect(Locator.text("Plan a trip."))
      .toHaveCount(1);
  }),
);

it.live("offers to watch while a page is open, and stops when it closes", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const watch = HtmlLocator.role("link", { name: "Watch" });
    const browser = { address: "https://www.example.com/tables", taken: false };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...thread, browser })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting({}))
      .expect(watch)
      .toHaveAttribute("href", "/live/main")
      .expect(Locator.text("Browsing example.com"))
      .toExist()
      .loaded("thread", { ...thread, browser: { ...browser, taken: true } })
      .expect(Locator.text("You're in control"))
      .toExist()
      .expect(HtmlLocator.role("link", { name: "Go back" }))
      .toHaveAttribute("href", "/live/main")
      .loaded("thread", thread)
      .expect(watch)
      .toBeAbsent();
  }),
);

it.live("has one card about the page, whether it needs them or they're in control", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadView, props);
    const browser = { address: "https://www.example.com/tables", taken: false };
    const asks = [
      {
        id: uuid(70),
        toolCallId: "call-hand-over",
        kind: "hand-over" as const,
        message: "To book a table for Friday.",
        needs: "sign-in" as const,
        site: "example.com",
      },
    ];

    scene
      .expectMount(PastedFiles())
      .loaded("thread", { ...thread, browser, asks })
      .expectMount(FollowLatest({ sent: null, unread: null }))
      .expectMount(Counting({}))
      .expect(HtmlLocator.role("link", { name: "Watch" }))
      .toBeAbsent()
      .expect(HtmlLocator.role("region", { name: "Waiting for you" }))
      .toBeAbsent()
      .loaded("thread", { ...thread, browser: { ...browser, taken: true }, asks })
      .expect(HtmlLocator.role("link", { name: "Go back" }))
      .toExist();
  }),
);
