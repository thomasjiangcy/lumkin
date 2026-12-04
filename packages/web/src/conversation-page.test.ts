import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Component } from "@effect/ui";
import { HtmlCommand } from "@effect/ui/html";
import { Effect } from "effect";

import { declinedResult } from "@lumkin/api";

import {
  ConversationPage,
  ConversationPageMessage,
  CheckClaude,
  RetryClaudeDownload,
  WaitForClaudeDownload,
  ClaudeSignIn,
  ConnectKey,
  ConnectSearch,
  DeclineAsks,
  FinishSignIn,
  Counting,
  FollowLatest,
  latest,
  PastedFiles,
  SendMessage,
  StartSignIn,
  UploadFile,
  StopTurn,
  UseClaude,
  CardLeaves,
  WaitToWelcome,
} from "./conversation-page.ts";

const props = { now: Date.UTC(2026, 10, 30, 23), timeZone: "Asia/Tokyo", enterSends: true };
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const asked = {
  type: "input" as const,
  data: {
    queueId: 1,
    receivedAt: props.now,
    content: [{ type: "text" as const, text: "What's in my notes?" }],
  },
};

const thread = {
  waiting: [],
  asks: [],
  connections: { model: { connected: true }, search: { connected: false } },
  connected: true,
  events: [
    { ...asked, id: 1, threadId: 1, createdAt: props.now },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [
          { type: "toolCall" as const, id: "call-1", name: "shell", arguments: { command: "ls" } },
        ],
        usage,
        stopReason: "toolUse" as const,
      },
      id: 2,
      threadId: 1,
      createdAt: props.now,
    },
    {
      type: "tool-finished" as const,
      data: {
        toolCallId: "call-1",
        content: [{ type: "text" as const, text: "trip.md" }],
        isError: false,
      },
      id: 3,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

const tool = HtmlLocator.role("button", { name: "Ran ls" });
const output = Locator.text("trip.md");

it.live("greets the owner before anything has been said", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        events: [],
        waiting: [],
        asks: [],
        connections: { model: { connected: true }, search: { connected: false } },
        connected: true,
      })
      .expectMount(FollowLatest({ room: null }))
      .expect(HtmlLocator.role("heading"))
      .toHaveText("Good morning.");
  }),
);

it.live("opens a tool's line to show what it gave back, and closes it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", thread)
      .expectMount(FollowLatest({ room: null }))
      .expectMount(Counting())
      .expect(output)
      .toBeAbsent()
      .click(tool)
      .expect(tool)
      .toHaveAttributes({ "aria-expanded": "true" })
      .expect(output)
      .toHaveCount(1)
      .click(tool)
      .expect(output)
      .toBeAbsent();
  }),
);

it.live("opens a tool's line before it's done, to read the line in full", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const command = "du -sh ~/Pictures/2026 ~/Pictures/Lightroom | sort -rh";
    const running = HtmlLocator.role("button", { name: `Running ${command}` });
    const started = (id: number, toolCallId: string, name: string) => ({
      type: "tool-started" as const,
      data: { toolCallId, name, arguments: {} },
      id,
      threadId: 1,
      createdAt: props.now,
    });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...thread,
        events: [
          { ...asked, id: 1, threadId: 1, createdAt: props.now },
          {
            type: "model-responded" as const,
            data: {
              api: "a",
              provider: "p",
              model: "m",
              content: [
                { type: "toolCall" as const, id: "call-1", name: "shell", arguments: { command } },
                { type: "toolCall" as const, id: "call-2", name: "current_time", arguments: {} },
              ],
              usage,
              stopReason: "toolUse" as const,
            },
            id: 2,
            threadId: 1,
            createdAt: props.now,
          },
          started(3, "call-1", "shell"),
          started(4, "call-2", "current_time"),
        ],
      })
      .expectMount(FollowLatest({ room: null }))
      .expect(HtmlLocator.role("button", { name: "Checking the time" }))
      .toBeDisabled()
      .click(running)
      .expect(running)
      .toHaveAttributes({ "aria-expanded": "true" });
  }),
);

it.live(
  "shows a thought under its heading, opens it to its words, and can't open one with none",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ConversationPage, props);
      const thinking = (thinking: string) => ({ type: "thinking" as const, thinking });
      const searching = HtmlLocator.role("button", { name: "Searching for concert listings" });
      const words = Locator.text("I'll look up this week.");

      scene
        .expectMount(PastedFiles())
        .loaded("thread", {
          ...thread,
          events: [
            { ...asked, id: 1, threadId: 1, createdAt: props.now },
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
              id: 2,
              threadId: 1,
              createdAt: props.now,
            },
          ],
        })
        .expectMount(FollowLatest({ room: null }))
        .expectMount(Counting())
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
  connections: { model: { connected: true }, search: { connected: false } },
  connected: true,
};

it.live("sends with Enter, and puts a message that didn't send back in the box", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .expect(send)
      .toBeDisabled()
      .type(box, "  Book the train  ")
      .keydown(box, "Enter")
      .expectExact(SendMessage.make({ key: "sent-1", text: "Book the train", files: [] }))
      .expect(box)
      .toHaveValue("")
      .expect(Locator.text("Book the train"))
      .toHaveCount(1)
      .resolve(
        SendMessage,
        ConversationPageMessage.FailedSendMessage({ key: "sent-1", text: "Book the train" }),
      )
      .expect(Locator.text("Book the train"))
      .toBeAbsent()
      .expect(box)
      .toHaveValue("Book the train")
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't send. Check your connection, and try again.");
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
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .change(attach, { files: [picture, notes] })
      .expectExact(uploadPicture, uploadNotes)
      .next(
        uploadPicture,
        ConversationPageMessage.ShowedPreview({ key: "file-1", url: "blob:dusk" }),
      )
      .expect(thumbnail)
      .toHaveAttributes({ src: "blob:dusk" })
      .next(
        uploadPicture,
        ConversationPageMessage.UploadProgressed({ key: "file-1", progress: 0.5 }),
      )
      .expect(HtmlLocator.role("progressbar", { name: "Uploading dusk.jpg" }))
      .toHaveCount(1)
      .type(box, "Which is better?")
      // Not until every file is up.
      .expect(send)
      .toBeDisabled()
      .next(uploadPicture, ConversationPageMessage.Uploaded({ key: "file-1", hash: "h1" }))
      .end(uploadPicture)
      // Shown from Lumkin once it has it, as it will be once sent.
      .expect(thumbnail)
      .toHaveAttributes({ src: "/files/h1" })
      .next(uploadNotes, ConversationPageMessage.Uploaded({ key: "file-2", hash: "h2" }))
      .end(uploadNotes)
      .expect(HtmlLocator.role("progressbar"))
      .toHaveCount(0)
      .click(send)
      .expectExact(
        SendMessage.make({
          key: "sent-1",
          text: "Which is better?",
          files: [sentPicture, sentNotes],
        }),
      )
      .expectMount(FollowLatest({ room: "exchange-sent-1" }))
      // In the message now, and no longer in the box.
      .expect(HtmlLocator.role("link", { name: "Open dusk.jpg" }))
      .toHaveAttributes({ href: "/files/h1" })
      .expect(HtmlLocator.role("button", { name: "Remove dusk.jpg" }))
      .toHaveCount(0)
      .resolve(
        SendMessage,
        ConversationPageMessage.FailedSendMessage({ key: "sent-1", text: "Which is better?" }),
      )
      // Back in the box with what was written, ready to send again.
      .expect(HtmlLocator.role("button", { name: "Remove dusk.jpg" }))
      .toHaveCount(1)
      .expect(HtmlLocator.role("button", { name: "Remove notes.txt" }))
      .toHaveCount(1)
      .expect(send)
      .toBeDisabled(false);
  }),
);

it.live("sends files alone, dropped anywhere on the page", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const dropped = UploadFile.make({ key: "file-1", file: notes });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .fire(box, "dragenter")
      .expect(Locator.text("Drop files to attach them"))
      .toHaveCount(1)
      .drop(box, { files: [notes] })
      .expectExact(dropped)
      .expect(Locator.text("Drop files to attach them"))
      .toBeAbsent()
      .next(dropped, ConversationPageMessage.Uploaded({ key: "file-1", hash: "h2" }))
      .end(dropped)
      .click(send)
      .expectExact(
        SendMessage.make({
          key: "sent-1",
          text: "",
          files: [{ ...sentNotes }],
        }),
      )
      .expectMount(FollowLatest({ room: "exchange-sent-1" }))
      .expect(HtmlLocator.role("link", { name: "Download notes.txt" }))
      .toHaveAttributes({ href: "/files/h2?name=notes.txt", download: "notes.txt" })
      .resolve(
        SendMessage,
        ConversationPageMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: 1,
          time: props.now,
        }),
      )
      .expectMount(FollowLatest({ room: "exchange-sent-1" }));
  }),
);

it.live("attaches files pasted into the message box", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .mounted(PastedFiles, [picture])
      .expectExact(uploadPicture)
      .next(uploadPicture, ConversationPageMessage.Uploaded({ key: "file-1", hash: "h1" }))
      .end(uploadPicture)
      .expect(thumbnail)
      .toHaveAttributes({ src: "/files/h1" });
  }),
);

it.live("stops an upload when its file is removed, and won't send with a file that failed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .change(attach, { files: [picture, notes] })
      .expectExact(uploadPicture, uploadNotes)
      .click(HtmlLocator.role("button", { name: "Remove dusk.jpg" }))
      .expectExact(uploadNotes)
      .expect(thumbnail)
      .toHaveCount(0)
      .next(
        uploadNotes,
        ConversationPageMessage.FailedUpload({ key: "file-2", failure: "Too large: at most 1 GB" }),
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
    const scene = yield* HtmlScene.make(ConversationPage, { ...props, enterSends: false });

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .type(box, "Book the train")
      .keydown(box, "Enter")
      .expectIgnored()
      .expect(box)
      .toHaveValue("Book the train")
      .click(send)
      .expectExact(SendMessage.make({ key: "sent-1", text: "Book the train", files: [] }))
      .resolve(
        SendMessage,
        ConversationPageMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: 1,
          time: props.now,
        }),
      );
  }),
);

const jump = HtmlLocator.role("button", { name: "Jump to latest" });

const said = Locator.text("What's in my notes?");

it.live("shows a message at the top as it's sent, once, and jumps back to the latest", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const sent = {
      events: [],
      waiting: [{ id: 1, content: asked.data.content, createdAt: props.now }],
      asks: [],
      connections: { model: { connected: true }, search: { connected: false } },
      connected: true,
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", empty)
      .expectMount(FollowLatest({ room: null }))
      .type(box, "What's in my notes?")
      .click(send)
      .expectExact(SendMessage.make({ key: "sent-1", text: "What's in my notes?", files: [] }))
      .expectMount(FollowLatest({ room: "exchange-sent-1" }))
      .expect(said)
      .toHaveCount(1)
      // The thread may have it before the server's answer is back.
      .loaded("thread", sent)
      .expectMount(Counting())
      .expect(said)
      .toHaveCount(1)
      .resolve(
        SendMessage,
        ConversationPageMessage.SucceededSendMessage({
          key: "sent-1",
          queueId: 1,
          time: props.now,
        }),
      )
      .expect(said)
      .toHaveCount(1)
      .expectMount(FollowLatest({ room: "exchange-sent-1" }))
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
      id: 4,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

it.live("turns Send into Stop while Lumkin works and nothing is written, and stops it once", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", thread)
      .expectMount(FollowLatest({ room: null }))
      .expectMount(Counting())
      .expect(Locator.text("Thinking"))
      .toHaveCount(1)
      // Once it's slow, it says for how long.
      .mounted(Counting, 5)
      .expect(Locator.text("Thinking · 5s"))
      .toHaveCount(1)
      .expect(send)
      .toBeAbsent()
      // Something written is sent, never stopped.
      .type(box, "Also")
      .expect(stop)
      .toBeAbsent()
      .expect(send)
      .toHaveCount(1)
      .type(box, "")
      .click(stop)
      .expectExact(StopTurn.make())
      .keepPending(StopTurn)
      // Pressed again before it's heard back, it still asks only once.
      .click(stop)
      .expectExact(StopTurn.make())
      .resolve(StopTurn, ConversationPageMessage.FinishedStop({ stopped: false }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't stop Lumkin. Check your connection, and try again.")
      .click(stop)
      .expectExact(StopTurn.make())
      .resolve(StopTurn, ConversationPageMessage.FinishedStop({ stopped: true }))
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

const pickOpenAi = HtmlLocator.role("button", { name: "OpenAI ChatGPT plan or API key" });
const pickAnthropic = HtmlLocator.role("button", { name: "Anthropic Claude plan or API key" });
const back = HtmlLocator.role("button", { name: "Back" });
const signIn = HtmlLocator.role("button", { name: "Sign in" });
const heading = HtmlLocator.role("heading");
const connected = Locator.text("Connected");
const openSignIn = HtmlLocator.role("link", { name: "Sign in to ChatGPT" });
const pasted = HtmlLocator.role("textbox", { name: "http://127.0.0.1:1455/auth/callback?…" });
const finish = HtmlLocator.role("button", { name: "Finish" });
const link = (n: number) => `https://auth.openai.com/api/accounts/authorize?state=${n}`;
const address = "http://127.0.0.1:1455/auth/callback?code=ac_1&state=1";

it.live("signs in to ChatGPT with the address pasted back, with a new link if it fails", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickOpenAi)
      .click(signIn)
      .expectExact(StartSignIn.make())
      .expect(pasted)
      .toBeDisabled()
      .resolve(StartSignIn, ConversationPageMessage.GotSignInLink({ url: link(1) }))
      .expect(openSignIn)
      .toHaveAttributes({ href: link(1), target: "_blank" })
      .expect(finish)
      .toBeDisabled()
      .type(pasted, address)
      .click(finish)
      .expectExact(FinishSignIn.make({ address }))
      .expect(HtmlLocator.role("button", { name: "Signing in…" }))
      .toBeDisabled()
      .resolve(FinishSignIn, ConversationPageMessage.FailedSignIn())
      // Each link works once.
      .expectExact(StartSignIn.make())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't work. Sign in to ChatGPT again, and paste what it ends on.")
      .expect(pasted)
      .toHaveValue("")
      .resolve(StartSignIn, ConversationPageMessage.GotSignInLink({ url: link(2) }))
      .expect(openSignIn)
      .toHaveAttributes({ href: link(2) })
      .type(pasted, address)
      .click(finish)
      .expectExact(FinishSignIn.make({ address }))
      .resolve(FinishSignIn, ConversationPageMessage.SignedIn())
      .loaded("thread", empty)
      .expect(connected)
      .toHaveText("Connected")
      .expect(finish)
      .toBeAbsent()
      // A moment later, the old words fade, then the card goes as the greeting comes.
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .expectMount(CardLeaves({ going: false }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Hi, I'm Lumkin.")
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Good morning.")
      .expectMount(CardLeaves({ going: true }))
      .mounted(CardLeaves)
      .expect(connected)
      .toBeAbsent();
  }),
);

const useKey = HtmlLocator.role("button", { name: "Or use an OpenAI API key" });
const keyBox = HtmlLocator.placeholder("Paste your OpenAI API key");
const connect = HtmlLocator.role("button", { name: "Connect" });

it.live("connects an OpenAI API key instead, and can go back to the plan and the providers", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickOpenAi)
      .click(back)
      .expect(signIn)
      .toBeAbsent()
      .click(pickOpenAi)
      .click(useKey)
      .expect(signIn)
      .toBeAbsent()
      .click(back)
      .click(useKey)
      .expect(connect)
      .toBeDisabled()
      .type(keyBox, "sk-test")
      .click(connect)
      .expectExact(ConnectKey.make({ provider: "openai", key: "sk-test" }))
      .expect(HtmlLocator.role("button", { name: "Connecting…" }))
      .toBeDisabled()
      .resolve(ConnectKey, ConversationPageMessage.FailedKey())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      // What was typed stays, to try again.
      .expect(keyBox)
      .toHaveValue("sk-test")
      .click(connect)
      .expectExact(ConnectKey.make({ provider: "openai", key: "sk-test" }))
      .resolve(ConnectKey, ConversationPageMessage.ConnectedKey())
      .loaded("thread", empty)
      .expect(connected)
      .toHaveText("Connected")
      // A moment later, the old words fade, then the card goes as the greeting comes.
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .expectMount(CardLeaves({ going: false }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Hi, I'm Lumkin.")
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Good morning.")
      .expectMount(CardLeaves({ going: true }))
      .mounted(CardLeaves)
      .expect(connected)
      .toBeAbsent()
      .expect(keyBox)
      .toBeAbsent();
  }),
);

const anthropicKeyBox = HtmlLocator.placeholder("Paste your Anthropic API key");
const useAnthropicKey = HtmlLocator.role("button", { name: "Or use an Anthropic API key" });
const checking = Locator.text("Checking Claude Code…");
const tryAgain = HtmlLocator.role("button", { name: "Try again" });

it.live("checks Claude Code once Anthropic is picked, and says whether it's signed in", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .expect(checking)
      .toHaveCount(1)
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(Locator.text("Claude Code here isn't signed in"))
      .toHaveCount(1)
      // Checked again each time it's opened.
      .click(back)
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(
        CheckClaude,
        ConversationPageMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }),
      )
      .expect(Locator.text("Claude Max"))
      .toHaveCount(1)
      .expect(Locator.text("Signed in to Claude Code here"))
      .toHaveCount(1)
      .expect(tryAgain)
      .toBeAbsent();
  }),
);

const claudeSignIn = HtmlLocator.role("button", { name: "Sign in" });
const cancel = HtmlLocator.role("button", { name: "Cancel" });
const signedOut = Locator.text("Claude Code here isn't signed in");

it.live("opens Claude Code's own sign-in, and checks again once it ends", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(Locator.text("Sign in opens Claude Code's own sign-in", { exact: false }))
      .toHaveCount(1)
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .expect(Locator.text("Signing in to Claude Code here"))
      .toHaveCount(1)
      // Nothing to leave by while it runs, but Cancel.
      .expect(back)
      .toBeAbsent()
      .expect(useAnthropicKey)
      .toBeAbsent()
      .mounted(ClaudeSignIn, 1000)
      .expectExact(CheckClaude.make())
      .resolve(
        CheckClaude,
        ConversationPageMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }),
      )
      .expect(Locator.text("Signed in to Claude Code here"))
      .toHaveCount(1)
      .expect(cancel)
      .toBeAbsent();
  }),
);

it.live("says when Claude Code's sign-in can't open, and opens it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .mounted(ClaudeSignIn, 4000)
      .expect(Locator.text("Couldn't open Claude Code's sign-in"))
      .toHaveCount(1)
      .click(tryAgain)
      .expectMount(ClaudeSignIn())
      .mounted(ClaudeSignIn, 1000)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1);
  }),
);

it.live("cancels Claude Code's sign-in, and checks again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .click(cancel)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .expect(claudeSignIn)
      .toHaveCount(1);
  }),
);

const useIt = HtmlLocator.role("button", { name: "Use it" });

it.live("uses the Claude plan once Claude Code is signed in, and greets", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(
        CheckClaude,
        ConversationPageMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }),
      )
      .click(useIt)
      .expectExact(UseClaude.make())
      .expect(HtmlLocator.role("button", { name: "Connecting…" }))
      .toBeDisabled()
      .expect(back)
      .toBeDisabled()
      // Not connected: it says so, and Use it comes back.
      .resolve(UseClaude, ConversationPageMessage.FailedUseClaude())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't connect. Check your connection, and try again.")
      .click(useIt)
      .expectExact(UseClaude.make())
      .resolve(UseClaude, ConversationPageMessage.UsedClaude())
      .loaded("thread", empty)
      .expect(connected)
      .toHaveText("Connected")
      .expect(useIt)
      .toBeAbsent()
      .expect(back)
      .toBeAbsent()
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .expectMount(CardLeaves({ going: false }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expect(heading)
      .toHaveText("Good morning.")
      .expectMount(CardLeaves({ going: true }))
      .mounted(CardLeaves)
      .expect(connected)
      .toBeAbsent();
  }),
);

it.live("downloads Claude Code the first time, showing how far it has come, then checks it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.DownloadingClaude({ received: 0, total: null }))
      .expect(Locator.text("Downloading Claude Code…"))
      .toHaveCount(1)
      .expect(Locator.text("Only the first time, about 140 MB.", { exact: false }))
      .toHaveCount(1)
      .expectExact(WaitForClaudeDownload.make())
      .resolve(WaitForClaudeDownload, ConversationPageMessage.WaitedForClaudeDownload())
      .expectExact(CheckClaude.make())
      .resolve(
        CheckClaude,
        ConversationPageMessage.DownloadingClaude({ received: 58_000_000, total: 141_000_000 }),
      )
      .expect(Locator.text("Downloading Claude Code · 58 of 141 MB"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("progressbar"))
      .toHaveAttributes({ value: "58000000", max: "141000000" })
      .expectExact(WaitForClaudeDownload.make())
      .resolve(WaitForClaudeDownload, ConversationPageMessage.WaitedForClaudeDownload())
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .expect(HtmlLocator.role("progressbar"))
      .toBeAbsent();
  }),
);

it.live("says when Claude Code's download failed, and downloads it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.FailedClaudeDownload())
      .expect(Locator.text("Couldn't download Claude Code"))
      .toHaveCount(1)
      .expect(Locator.text("Lumkin gets it from Anthropic", { exact: false }))
      .toHaveCount(1)
      .click(tryAgain)
      .expectExact(RetryClaudeDownload.make())
      .expect(Locator.text("Downloading Claude Code…"))
      .toHaveCount(1)
      .resolve(
        RetryClaudeDownload,
        ConversationPageMessage.DownloadingClaude({ received: 0, total: null }),
      )
      .expectExact(WaitForClaudeDownload.make())
      .resolve(WaitForClaudeDownload, ConversationPageMessage.WaitedForClaudeDownload())
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1);
  }),
);

it.live("offers to check Claude Code again when it can't be asked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.FailedCheckClaude())
      .expect(Locator.text("Couldn't check Claude Code"))
      .toHaveCount(1)
      .click(tryAgain)
      .expectExact(CheckClaude.make())
      .expect(checking)
      .toHaveCount(1)
      .expect(tryAgain)
      .toBeAbsent()
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(Locator.text("Claude Code here isn't signed in"))
      .toHaveCount(1);
  }),
);

it.live("connects an Anthropic API key, from under the Claude plan", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", {
        ...empty,
        connections: { model: { connected: false }, search: { connected: false } },
      })
      .expectMount(FollowLatest({ room: null }))
      .click(pickAnthropic)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .click(useAnthropicKey)
      .type(anthropicKeyBox, "sk-ant-test")
      // Back to the plan, with nothing kept.
      .click(back)
      .expect(anthropicKeyBox)
      .toBeAbsent()
      .click(useAnthropicKey)
      .expect(anthropicKeyBox)
      .toHaveValue("")
      .type(anthropicKeyBox, "sk-ant-test")
      .click(connect)
      .expectExact(ConnectKey.make({ provider: "anthropic", key: "sk-ant-test" }))
      .expect(back)
      .toBeDisabled()
      .resolve(ConnectKey, ConversationPageMessage.ConnectedKey())
      .loaded("thread", empty)
      .expect(connected)
      .toHaveText("Connected")
      .expect(back)
      .toBeAbsent()
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .expectMount(CardLeaves({ going: false }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expectMount(CardLeaves({ going: true }))
      .mounted(CardLeaves)
      .expect(anthropicKeyBox)
      .toBeAbsent();
  }),
);

type Failure = { message: string; retryable: boolean; reason?: string; resetAt?: number };

/** A turn whose last model call failed. */
const failedWith = (error: Failure, api = "claude-code", provider = "anthropic") => ({
  ...empty,
  events: [
    { ...asked, id: 1, threadId: 1, createdAt: props.now },
    {
      type: "model-responded" as const,
      data: { api, provider, model: "m", content: [], usage, stopReason: "error" as const, error },
      id: 2,
      threadId: 1,
      createdAt: props.now,
    },
    {
      type: "turn-finished" as const,
      data: { reason: "failed" as const },
      id: 3,
      threadId: 1,
      createdAt: props.now,
    },
  ],
});

const hour = 3_600_000;

it.live("says when the Claude plan's limit resets, in the owner's time", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const limit = { message: "", retryable: false, reason: "QuotaExhaustedError" };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith({ ...limit, resetAt: props.now + 7 * hour }))
      .expectMount(FollowLatest({ room: null }))
      .expect(Locator.text("You've reached your Claude plan's usage limit.", { exact: false }))
      .toHaveCount(1)
      .expect(Locator.text("It resets at 3:00 PM.", { exact: false }))
      .toHaveCount(1)
      .loaded("thread", failedWith({ ...limit, resetAt: props.now + 3 * 24 * hour }))
      .expect(Locator.text("It resets on Friday at 8:00 AM.", { exact: false }))
      .toHaveCount(1);
  }),
);

const signInAgain = HtmlLocator.role("button", { name: "Sign in again" });

it.live("leads back to Claude Code's sign-in when the plan's sign-in has lapsed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const lapsed = {
      message: "Claude Code here isn't signed in to the Claude plan any more.",
      retryable: false,
      reason: "AuthenticationError",
    };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith(lapsed))
      .expectMount(FollowLatest({ room: null }))
      .expect(
        Locator.text("Claude Code isn't signed in to your Claude plan any more.", { exact: false }),
      )
      .toHaveCount(1)
      .expect(signedOut)
      .toBeAbsent()
      .click(signInAgain)
      .expectExact(CheckClaude.make())
      .resolve(CheckClaude, ConversationPageMessage.CheckedClaude({ signedIn: false, plan: null }))
      .expect(signedOut)
      .toHaveCount(1)
      .click(claudeSignIn)
      .expectMount(ClaudeSignIn())
      .mounted(ClaudeSignIn, 1000)
      .expectExact(CheckClaude.make())
      .resolve(
        CheckClaude,
        ConversationPageMessage.CheckedClaude({ signedIn: true, plan: "Claude Max" }),
      )
      .click(useIt)
      .expectExact(UseClaude.make())
      .resolve(UseClaude, ConversationPageMessage.UsedClaude())
      .expect(connected)
      .toHaveText("Connected")
      .expectExact(WaitToWelcome.make({ ms: 900 }))
      .expectMount(CardLeaves({ going: false }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expectExact(WaitToWelcome.make({ ms: 220 }))
      .resolve(WaitToWelcome, ConversationPageMessage.WaitedToWelcome())
      .expectMount(CardLeaves({ going: true }))
      .mounted(CardLeaves)
      .expect(connected)
      .toBeAbsent();
  }),
);

it.live("offers to connect again when another provider turns Lumkin down", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const refused = { message: "InvalidKey", retryable: false, reason: "AuthenticationError" };

    scene
      .expectMount(PastedFiles())
      .loaded("thread", failedWith(refused, "openai-responses", "openai"))
      .expectMount(FollowLatest({ room: null }))
      .expect(Locator.text("OpenAI didn't accept Lumkin's connection.", { exact: false }))
      .toHaveCount(1)
      .expect(pickAnthropic)
      .toBeAbsent()
      .click(HtmlLocator.role("button", { name: "Connect it again" }))
      .expect(pickAnthropic)
      .toHaveCount(1);
  }),
);

it.live("shows the provider's own words for a failure Lumkin has none for", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);
    const message = "Invalid request. The model `gpt-0` does not exist.";

    scene
      .expectMount(PastedFiles())
      .loaded(
        "thread",
        failedWith(
          { message, retryable: false, reason: "InvalidRequestError" },
          "openai-responses",
          "openai",
        ),
      )
      .expectMount(FollowLatest({ room: null }))
      .expect(Locator.text("OpenAI couldn't answer this.", { exact: false }))
      .toHaveCount(1)
      .expect(Locator.text(message))
      .toHaveCount(1);
  }),
);

const searching = {
  type: "toolCall" as const,
  id: "call-search",
  name: "web_search",
  arguments: { objective: "Kyoto concerts this weekend", queries: ["Kyoto Concert Hall"] },
};

const waitingToSearch = {
  ...empty,
  asks: [{ toolCallId: "call-search", capability: "search" as const }],
  events: [
    { ...asked, id: 1, threadId: 1, createdAt: props.now },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [searching],
        usage,
        stopReason: "toolUse" as const,
      },
      id: 2,
      threadId: 1,
      createdAt: props.now,
    },
    {
      type: "tool-started" as const,
      data: { toolCallId: "call-search", name: "web_search", arguments: searching.arguments },
      id: 3,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

const searched = {
  ...waitingToSearch,
  asks: [],
  events: [
    ...waitingToSearch.events,
    {
      type: "tool-finished" as const,
      data: {
        toolCallId: "call-search",
        content: [{ type: "text" as const, text: "[1] Kyoto Concert Hall" }],
        isError: false,
      },
      id: 4,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

const skipped = {
  ...searched,
  events: [
    ...waitingToSearch.events,
    {
      type: "tool-finished" as const,
      data: {
        toolCallId: "call-search",
        content: [{ type: "text" as const, text: declinedResult("search") }],
        isError: true,
      },
      id: 4,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

const answered = {
  ...searched,
  events: [
    ...searched.events,
    {
      type: "turn-finished" as const,
      data: { reason: "done" as const },
      id: 5,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

const searchKeyBox = HtmlLocator.placeholder("Paste your Parallel API key");
const connectSearch = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });
const searchConnected = Locator.text("Connected web search, with Parallel");

it.live(
  "asks for a Parallel key under the search that needs it, and says once it's connected",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ConversationPage, props);

      scene
        .expectMount(PastedFiles())
        .loaded("thread", waitingToSearch)
        .expectMount(FollowLatest({ room: null }))
        .expect(Locator.text("Connect web search to look this up"))
        .toHaveCount(1)
        .expect(HtmlLocator.role("link", { name: "Get a key from Parallel" }))
        .toHaveAttribute("href", "https://platform.parallel.ai")
        .expect(connectSearch)
        .toBeDisabled()
        .type(searchKeyBox, "pk-wrong")
        .click(connectSearch)
        .expectExact(ConnectSearch.make({ key: "pk-wrong" }))
        .resolve(ConnectSearch, ConversationPageMessage.FailedSearchKey({ failure: "refused" }))
        .expect(HtmlLocator.role("alert"))
        .toHaveText(
          "Parallel didn't accept that key. Copy it again from Parallel, and paste it here.",
        )
        .type(searchKeyBox, "pk-right")
        .expect(HtmlLocator.role("alert"))
        .toBeAbsent()
        .click(connectSearch)
        .expectExact(ConnectSearch.make({ key: "pk-right" }))
        .resolve(ConnectSearch, ConversationPageMessage.ConnectedSearch())
        .loaded("thread", searched)
        .expectMount(Counting())
        .expect(searchConnected)
        .toHaveCount(1)
        .expect(searchKeyBox)
        .toBeAbsent()
        .expect(
          HtmlLocator.role("button", { name: "Searched the web for Kyoto concerts this weekend" }),
        )
        .toHaveCount(1)
        .loaded("thread", answered)
        // The turn is over, so the button sends again.
        .expect(stop)
        .toBeAbsent()
        .expect(send)
        .toBeDisabled();
    }),
);

it.live("goes on without searching when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .expectMount(PastedFiles())
      .loaded("thread", waitingToSearch)
      .expectMount(FollowLatest({ room: null }))
      .click(notNow)
      .expectExact(DeclineAsks.make({ toolCallIds: ["call-search"] }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineAsks, ConversationPageMessage.FinishedDecline({ declined: false }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(notNow)
      .expectExact(DeclineAsks.make({ toolCallIds: ["call-search"] }))
      .resolve(DeclineAsks, ConversationPageMessage.FinishedDecline({ declined: true }))
      .loaded("thread", skipped)
      .expectMount(Counting())
      .expect(searchKeyBox)
      .toBeAbsent()
      .expect(Locator.text("Searching the web for Kyoto concerts this weekend · skipped"))
      .toHaveCount(1)
      .expect(searchConnected)
      .toBeAbsent();
  }),
);
