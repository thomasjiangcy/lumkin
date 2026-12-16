import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Schedule,
  Schema,
} from "effect";
import { LanguageModel, Prompt, Tool, Toolkit } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { declinedResult } from "@lumkin/api";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Database } from "#database/database.ts";
import { none } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { Models } from "#model/models.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { Google } from "#connections/google.ts";
import { McpServers } from "#mcp/servers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { ClaudeConversations, claudePlan, CurrentThread } from "#claude-code/model.ts";
import { classifyError, Model, whole } from "#model/model.ts";
import { firstAsk } from "#thread/compaction.ts";
import { stoppedNote } from "#thread/prompt.ts";
import { calls, setRules, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, ServerSearch } from "./new-database.ts";
import { Telegram } from "#connections/telegram.ts";

/**
 * Claude Code conversations through the Claude Code the Agent SDK installs, asking the emulator at
 * `url` with a made-up key, in a home and data folder of its own. A new one each time, as after
 * Lumkin starts again.
 */
const ClaudeCodeAt = (
  url: string,
  home: string,
  // A made-up API key, unless the test is of a plan's sign-in.
  auth: Record<string, string> = { ANTHROPIC_API_KEY: "test" },
) =>
  ClaudeConversations.layer({ ...auth, ANTHROPIC_BASE_URL: url }).pipe(
    Layer.provide(Layer.fresh(ClaudeCode.layer)),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          HOME: home,
          PATH: process.env["PATH"],
          CLAUDE_CONFIG_DIR: home,
          LUMKIN_DATA_DIR: home,
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

const note = Tool.make("note", {
  description: "Keeps a note.",
  parameters: Schema.Struct({ text: Schema.String }),
});

/** Asks for a reply in `thread`, as a step does: offering tools it runs itself, if any. */
const ask = (
  messages: ReadonlyArray<Prompt.MessageEncoded>,
  thread = 1,
  tools: ReadonlyArray<typeof note> = [],
  // "none", as for a summary.
  toolChoice: "auto" | "none" = "auto",
) =>
  LanguageModel.streamText({
    prompt: Prompt.make(messages),
    toolkit: Toolkit.make(...tools),
    toolChoice,
    disableToolCallResolution: true,
    toolCallValidation: "deferred",
  }).pipe(
    whole,
    Effect.provide(claudePlan({ model: "claude-opus-5-5" })),
    Effect.provideService(CurrentThread, thread),
  );

/**
 * A reply as Lumkin keeps it, and puts it back in the prompt: its text and tool calls, with what
 * came with them.
 */
const asSent = (reply: LanguageModel.GenerateTextResponse<any>): Prompt.MessageEncoded => ({
  role: "assistant",
  content: reply.content.flatMap((part): Array<Prompt.AssistantMessagePartEncoded> =>
    part.type === "text"
      ? [{ type: "text", text: part.text, options: part.metadata }]
      : part.type === "tool-call"
        ? [
            {
              type: "tool-call",
              id: part.id,
              name: part.name,
              params: part.params,
              options: part.metadata,
            },
          ]
        : [],
  ),
});

/** Each of the reply's tool calls answered, as Lumkin answers them after running the tools. */
const answered = (
  reply: LanguageModel.GenerateTextResponse<any>,
  result: string,
  isFailure = false,
): Prompt.MessageEncoded => ({
  role: "tool",
  content: reply.toolCalls.map((call) => ({
    type: "tool-result" as const,
    id: call.id,
    name: call.name,
    isFailure,
    result,
  })),
});

/** Each of the reply's tool calls answered as Lumkin does once the owner says not now. */
const declined = (reply: LanguageModel.GenerateTextResponse<any>) =>
  answered(reply, declinedResult("search"), true);

const markOf = (reply: LanguageModel.GenerateTextResponse<any>) =>
  reply.content.find((part) => part.type === "text")?.metadata["claudeCode"];

const sessionOf = (reply: LanguageModel.GenerateTextResponse<any>) => {
  const mark = markOf(reply);
  return typeof mark === "object" && mark !== null && "session" in mark ? mark.session : undefined;
};

/** What Claude Code sent the emulator in its `index`th request, in the emulator's words. */
const sent = (url: string, index: number) =>
  Effect.map(calls(url), (all): ReadonlyArray<{ role: string; text: string }> =>
    (all[index]?.messages ?? []).map((message: any) => ({
      role: message.role,
      text: (message.parts ?? []).map((part: any) => part.text ?? part.output ?? "").join("\n"),
    })),
  );

const system = { role: "system", content: "Keep replies short." } as const;

const withHome = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()).pipe(
  Effect.provide(NodeServices.layer),
);

it.live("answers through Claude Code, as Lumkin, and marks where the reply came from", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;

    const reply = yield* ask([system, { role: "user", content: "Hello." }]).pipe(
      Effect.provide(ClaudeCodeAt(url, home)),
    );
    const request = yield* sent(url, 0);

    expect(reply.text).toBe("Hi.");
    expect(markOf(reply)).toEqual({
      session: expect.any(String),
      uuid: expect.any(String),
      seen: expect.any(String),
      thread: 1,
    });
    // Claude Code's own instructions, with Lumkin's after them.
    expect(request[0]?.text).toContain("You are answering as Lumkin");
    expect(request[0]?.text).toContain("Keep replies short.");
    expect(request.filter(({ role }) => role === "user").map(({ text }) => text)).toEqual([
      "Hello.",
    ]);
  }).pipe(Effect.scoped),
);

it.live("goes on with the same conversation, also after Lumkin starts again", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Hello." }] as const;

    const [reply, again] = yield* Effect.gen(function* () {
      const reply = yield* ask(first);
      const again = yield* ask([...first, asSent(reply), { role: "user", content: "And now?" }]);
      return [reply, again] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    // A new Claude Code process, as after a restart, picks the conversation up where it was.
    const restarted = yield* ask([
      ...first,
      asSent(reply),
      { role: "user", content: "And now?" },
      asSent(again),
      { role: "user", content: "One more." },
    ]).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(sessionOf(again)).toBe(sessionOf(reply));
    expect(sessionOf(restarted)).toBe(sessionOf(reply));
    // Each request has the conversation so far, with nothing told twice.
    expect((yield* sent(url, 2)).filter(({ role }) => role !== "system")).toEqual([
      { role: "user", text: "Hello." },
      { role: "assistant", text: "Hi." },
      { role: "user", text: "And now?" },
      { role: "assistant", text: "Hi." },
      { role: "user", text: "One more." },
    ]);
  }).pipe(Effect.scoped),
);

it.live("tells Claude Code what it never saw as the conversation before", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;

    // Answered by another model, which Claude Code has no record of.
    yield* ask([
      system,
      { role: "user", content: "Hello." },
      { role: "assistant", content: [{ type: "text", text: "Hello from another model." }] },
      { role: "user", content: "Who are you?" },
    ]).pipe(Effect.provide(ClaudeCodeAt(url, home)));
    const told = (yield* sent(url, 0)).filter(({ role }) => role === "user");

    expect(told).toHaveLength(1);
    expect(told[0]?.text).toMatch(
      /^<conversation-checkpoint>[\s\S]*<user>\nHello.\n<\/user>\n<assistant>\nHello from another model.\n<\/assistant>\n<\/conversation-checkpoint>\n\nWho are you\?$/,
    );
  }).pipe(Effect.scoped),
);

it.live("tells Claude Code Lumkin's notes after the owner's words, as its own are", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;

    yield* ask(
      [
        system,
        { role: "user", content: "Find flights to Kyoto." },
        { role: "system", content: "You're in a thread forked from message 1." },
      ],
      2,
    ).pipe(Effect.provide(ClaudeCodeAt(url, home)));
    const told = (yield* sent(url, 0)).filter(({ role }) => role === "user");

    expect(told.map(({ text }) => text)).toEqual([
      "Find flights to Kyoto.\n<system-reminder>\nYou're in a thread forked from message 1.\n</system-reminder>",
    ]);
  }).pipe(Effect.scoped),
);

it.live("keeps a conversation for each thread", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;
    const hello = [system, { role: "user", content: "Hello." }] as const;

    const [one, two] = yield* Effect.all([ask(hello, 1), ask(hello, 2)], {
      concurrency: "unbounded",
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(sessionOf(one)).not.toBe(sessionOf(two));
  }).pipe(Effect.scoped),
);

it.live(
  "goes on from main's reply in a thread on a copy of its own, leaving main's as it was",
  () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);
      const home = yield* withHome;
      const hello = [system, { role: "user", content: "Hello." }] as const;

      const [reply, inThread, inMain] = yield* Effect.gen(function* () {
        const reply = yield* ask(hello, 1);
        const inThread = yield* ask(
          [...hello, asSent(reply), { role: "user", content: "In the thread." }],
          2,
        );
        const inMain = yield* ask(
          [...hello, asSent(reply), { role: "user", content: "In main." }],
          1,
        );
        return [reply, inThread, inMain] as const;
      }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

      // After a restart, the thread goes on in its own.
      const again = yield* ask(
        [
          ...hello,
          asSent(reply),
          { role: "user", content: "In the thread." },
          asSent(inThread),
          { role: "user", content: "Once more." },
        ],
        2,
      ).pipe(Effect.provide(ClaudeCodeAt(url, home)));

      expect(sessionOf(inThread)).not.toBe(sessionOf(reply));
      expect(sessionOf(inMain)).toBe(sessionOf(reply));
      expect(sessionOf(again)).toBe(sessionOf(inThread));

      const told = (index: number) =>
        Effect.map(sent(url, index), (messages) =>
          messages.filter(({ role }) => role !== "system"),
        );
      // Each from Claude Code's own record, never told again, and main's without the thread's.
      expect(yield* told(1)).toEqual([
        { role: "user", text: "Hello." },
        { role: "assistant", text: "Hi." },
        { role: "user", text: "In the thread." },
      ]);
      expect(yield* told(2)).toEqual([
        { role: "user", text: "Hello." },
        { role: "assistant", text: "Hi." },
        { role: "user", text: "In main." },
      ]);
      expect(yield* told(3)).toEqual([
        { role: "user", text: "Hello." },
        { role: "assistant", text: "Hi." },
        { role: "user", text: "In the thread." },
        { role: "assistant", text: "Hi." },
        { role: "user", text: "Once more." },
      ]);
    }).pipe(Effect.scoped),
);

/** A reply as it was marked before threads: without the thread it was in. */
const markedBeforeThreads = (message: Prompt.MessageEncoded): Prompt.MessageEncoded =>
  message.role !== "assistant" || typeof message.content === "string"
    ? message
    : {
        ...message,
        content: message.content.map((part) => {
          const options = part.options ?? {};
          const mark = options["claudeCode"];
          return typeof mark === "object" && mark !== null
            ? {
                ...part,
                options: {
                  ...options,
                  claudeCode: Object.fromEntries(
                    Object.entries(mark).filter(([key]) => key !== "thread"),
                  ),
                },
              }
            : part;
        }),
      };

it.live("goes on from a reply marked before threads on a copy of its own", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;
    const hello = [system, { role: "user", content: "Hello." }] as const;

    const reply = yield* ask(hello, 1).pipe(Effect.provide(ClaudeCodeAt(url, home)));
    const next = yield* ask(
      [...hello, markedBeforeThreads(asSent(reply)), { role: "user", content: "And now?" }],
      1,
    ).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(sessionOf(next)).not.toBe(sessionOf(reply));
    expect((yield* sent(url, 1)).filter(({ role }) => role !== "system")).toEqual([
      { role: "user", text: "Hello." },
      { role: "assistant", text: "Hi." },
      { role: "user", text: "And now?" },
    ]);
  }).pipe(Effect.scoped),
);

/** Lumkin, with Claude Code asking the emulator at `url`, kept in `home`. */
const LumkinOnClaude = (
  url: string,
  home: string,
  auth: Record<string, string> = { ANTHROPIC_API_KEY: "test" },
) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Layer.merge(Server, Workers).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide([none, inProcess, toListeners, toWorkers]),
        Layer.provideMerge(
          inNewDataDirectory(
            Layer.mergeAll(
              Models.layer.pipe(
                Layer.provide(ClaudeConversations.layer({ ...auth, ANTHROPIC_BASE_URL: url })),
                Layer.provideMerge(
                  Layer.mergeAll(
                    ChatGpt.layer,
                    OpenAiApi.layer,
                    AnthropicApi.layer,
                    ClaudePlan.layer,
                    ServerSearch,
                    Telegram.layer,
                    McpServers.layer.pipe(Layer.provideMerge(Google.layer)),
                    Layer.fresh(ClaudeCode.layer),
                  ),
                ),
                Layer.provideMerge(Database),
              ),
              LocalOutputs.layer,
              LocalFiles.layer,
            ),
          ),
        ),
      ),
    ),
    // Never the owner's own Claude Code setup.
    Layer.provide(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ HOME: home, CLAUDE_CONFIG_DIR: home }), {
        asPrimary: true,
      }),
    ),
  );

const Events = Schema.Struct({
  events: Schema.Array(Schema.Struct({ type: Schema.String, data: Schema.Unknown })),
});

it.live("answers the owner's messages on their Claude plan, once connected", () =>
  Effect.gen(function* () {
    const connected = yield* HttpClientRequest.post("/connections/claude").pipe(
      HttpClientRequest.bodyJsonUnsafe({}),
      HttpClient.execute,
    );
    yield* HttpClientRequest.post("/threads/main/messages").pipe(
      HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Hello." }] }),
      HttpClient.execute,
    );
    const events = yield* HttpClient.get("/threads/main/events").pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(Events)),
      Effect.map(({ events }) => events),
      Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
      Effect.retry(Schedule.spaced(Duration.millis(100))),
      Effect.timeout(Duration.seconds(30)),
    );

    expect(connected.status).toBe(204);
    expect(events.find(({ type }) => type === "model-responded")?.data).toMatchObject({
      api: "claude-code",
      provider: "anthropic",
      content: [
        {
          type: "text",
          text: "Hi.",
          providerData: { claudeCode: { session: expect.any(String) } },
        },
      ],
    });
    expect(events.at(-1)?.data).toEqual({ reason: "done" });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Effect.gen(function* () {
        const { url } = yield* startEmulator([
          { id: "reply", reply: [{ type: "text", text: "Hi." }] },
        ]);
        return LumkinOnClaude(url, yield* withHome);
      }).pipe(Layer.unwrap),
    ),
  ),
);

const noteThenDone = [
  { id: "done", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
  {
    id: "call",
    reply: [
      { type: "text", text: "Noting." },
      { type: "tool_call", name: "mcp__lumkin__note", arguments: { text: "milk" } },
    ],
  },
];

it.live("stops at Claude's call to a Lumkin tool, and carries the turn on with its result", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(noteThenDone);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const [called, done] = yield* Effect.gen(function* () {
      const called = yield* ask(first, 1, [note]);
      const done = yield* ask([...first, asSent(called), answered(called, "Noted.")], 1, [note]);
      return [called, done] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(called.finishReason).toBe("tool-calls");
    expect(called.toolCalls.map(({ name, params }) => ({ name, params }))).toEqual([
      { name: "note", params: { text: "milk" } },
    ]);
    expect(done.text).toBe("Done.");
    expect(sessionOf(done)).toBe(sessionOf(called));
    // Claude Code's own turn went on, with Lumkin's result as the tool's.
    expect((yield* calls(url))[1]?.messages?.map((message: any) => message.role)).toEqual([
      "system",
      "user",
      "system",
      "assistant",
      "tool",
    ]);
  }).pipe(Effect.scoped),
);

it.live("gives a tool's result to the conversation after Lumkin starts again", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(noteThenDone);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const called = yield* ask(first, 1, [note]).pipe(Effect.provide(ClaudeCodeAt(url, home)));
    // The process that called it is gone, so the conversation is picked up at the call.
    const done = yield* ask([...first, asSent(called), answered(called, "Noted.")], 1, [note]).pipe(
      Effect.provide(ClaudeCodeAt(url, home)),
    );

    expect(done.text).toBe("Done.");
    expect((yield* sent(url, 1)).find(({ role }) => role === "tool")?.text).toBe("Noted.");
    expect((yield* calls(url))[1]?.messages?.map((message: any) => message.role)).toEqual([
      "system",
      "user",
      "system",
      "assistant",
      "tool",
    ]);
  }).pipe(Effect.scoped),
);

it.live("gives a declined call's result to the conversation after it was idle and closed", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "search",
        match: { textContains: "Weather?" },
        times: 1,
        reply: [
          { type: "reasoning", text: "Looking it up." },
          { type: "tool_call", name: "mcp__lumkin__note", arguments: { text: "weather" } },
        ],
      },
      ...noteThenDone,
    ]);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const done = yield* Effect.gen(function* () {
      const noted = yield* ask(first, 1, [note]);
      const upToNoted = [
        ...first,
        asSent(noted),
        answered(noted, "Noted."),
        { role: "user", content: "Weather?" },
      ] as const;
      const searching = yield* ask(upToNoted, 1, [note]);
      yield* TestClock.adjust(Duration.minutes(5));
      yield* TestClock.withLive(Effect.sleep(Duration.seconds(1)));
      return yield* ask([...upToNoted, asSent(searching), declined(searching)], 1, [note]);
    }).pipe(Effect.provide(Layer.merge(ClaudeCodeAt(url, home), TestClock.layer())));

    expect(done.text).toBe("Done.");
  }).pipe(Effect.scoped),
);

it.live("runs Lumkin's tools when Claude calls them, on the owner's plan", () =>
  Effect.gen(function* () {
    yield* HttpClientRequest.post("/connections/claude").pipe(
      HttpClientRequest.bodyJsonUnsafe({}),
      HttpClient.execute,
    );
    yield* HttpClientRequest.post("/threads/main/messages").pipe(
      HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "What time is it?" }] }),
      HttpClient.execute,
    );
    const events = yield* HttpClient.get("/threads/main/events").pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(Events)),
      Effect.map(({ events }) => events),
      Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
      Effect.retry(Schedule.spaced(Duration.millis(100))),
      Effect.timeout(Duration.seconds(30)),
    );

    expect(events.map(({ type }) => type)).toEqual([
      "input",
      "model-responded",
      "tool-started",
      "tool-finished",
      "model-responded",
      "turn-finished",
    ]);
    expect(events[1]?.data).toMatchObject({
      content: [{ type: "toolCall", name: "current_time", arguments: {} }],
      stopReason: "toolUse",
    });
    expect(events[4]?.data).toMatchObject({ content: [{ type: "text", text: "It's late." }] });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Effect.gen(function* () {
        const { url } = yield* startEmulator([
          {
            id: "done",
            match: { hasToolResult: true },
            reply: [{ type: "text", text: "It's late." }],
          },
          {
            id: "call",
            reply: [{ type: "tool_call", name: "mcp__lumkin__current_time", arguments: {} }],
          },
        ]);
        return LumkinOnClaude(url, yield* withHome);
      }).pipe(Layer.unwrap),
    ),
  ),
);

// A made-up token for a Claude plan, so that Claude Code reads the plan's limits as it does.
const onPlan = { CLAUDE_CODE_OAUTH_TOKEN: "test-plan-token" };

it.live("fails a turn that reaches the plan's limit, saying when it resets, without retrying", () =>
  Effect.gen(function* () {
    const resets = Math.floor((yield* Clock.currentTimeMillis) / 1000) + 3600;
    const { url } = yield* startEmulator([
      {
        id: "limit",
        error: {
          status: 429,
          message: "Rate limited",
          type: "rate_limit_error",
          headers: {
            "anthropic-ratelimit-unified-status": "rejected",
            "anthropic-ratelimit-unified-reset": String(resets),
            "anthropic-ratelimit-unified-representative-claim": "five_hour",
          },
        },
      },
    ]);
    const home = yield* withHome;

    const error = yield* Effect.flip(ask([system, { role: "user", content: "Hello." }])).pipe(
      Effect.provide(ClaudeCodeAt(url, home, onPlan)),
    );

    expect(error.reason).toMatchObject({
      _tag: "QuotaExhaustedError",
      resetAt: DateTime.makeUnsafe(resets * 1000),
      metadata: { claudeCode: { text: expect.stringMatching(/^You've hit your 5-hour limit/) } },
    });
    expect(classifyError(error, 0)).toEqual({ kind: "fail" });
    expect(yield* calls(url)).toHaveLength(1);
  }).pipe(Effect.scoped),
);

it.live("fails a turn when Claude Code is no longer signed in, without retrying", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "signed-out",
        error: { status: 401, message: "Invalid token.", type: "authentication_error" },
      },
    ]);
    const home = yield* withHome;

    const error = yield* Effect.flip(ask([system, { role: "user", content: "Hello." }])).pipe(
      Effect.provide(ClaudeCodeAt(url, home, onPlan)),
    );

    expect(error.reason).toMatchObject({ _tag: "AuthenticationError" });
    expect(error.message).toContain("isn't signed in to the Claude plan any more");
    expect(classifyError(error, 0)).toEqual({ kind: "fail" });
  }).pipe(Effect.scoped),
);

const say = (text: string) =>
  HttpClientRequest.post("/threads/main/messages").pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
    HttpClient.execute,
  );

const afterTurns = (turns: number) =>
  HttpClient.get("/threads/main/events").pipe(
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Events)),
    Effect.map(({ events }) => events),
    Effect.filterOrFail(
      (events) => events.filter(({ type }) => type === "turn-finished").length === turns,
    ),
    Effect.retry(Schedule.spaced(Duration.millis(100))),
    Effect.timeout(Duration.seconds(30)),
  );

it.live("records why a turn on the plan failed, and when the plan's limit resets", () =>
  Effect.gen(function* () {
    const resets = Math.floor((yield* Clock.currentTimeMillis) / 1000) + 3600;
    const { url } = yield* startEmulator([
      {
        id: "limit",
        error: {
          status: 429,
          message: "Rate limited",
          type: "rate_limit_error",
          headers: {
            "anthropic-ratelimit-unified-status": "rejected",
            "anthropic-ratelimit-unified-reset": String(resets),
            "anthropic-ratelimit-unified-representative-claim": "five_hour",
          },
        },
      },
    ]);

    yield* Effect.gen(function* () {
      yield* HttpClientRequest.post("/connections/claude").pipe(
        HttpClientRequest.bodyJsonUnsafe({}),
        HttpClient.execute,
      );
      yield* say("Hello.");
      const limited = yield* afterTurns(1);

      yield* setRules(url, [
        {
          id: "signed-out",
          error: { status: 401, message: "Invalid token.", type: "authentication_error" },
        },
      ]);
      yield* say("Hello again.");
      const signedOut = (yield* afterTurns(2)).slice(limited.length);

      expect(limited.slice(1)).toMatchObject([
        {
          type: "model-responded",
          data: {
            api: "claude-code",
            stopReason: "error",
            error: { retryable: false, reason: "QuotaExhaustedError", resetAt: resets * 1000 },
          },
        },
        { type: "turn-finished", data: { reason: "failed" } },
      ]);
      expect(signedOut.slice(1)).toMatchObject([
        {
          type: "model-responded",
          data: {
            error: {
              message: expect.stringContaining("isn't signed in to the Claude plan any more"),
              retryable: false,
              reason: "AuthenticationError",
            },
          },
        },
        { type: "turn-finished", data: { reason: "failed" } },
      ]);
    }).pipe(Effect.provide(LumkinOnClaude(url, yield* withHome, onPlan)));
  }).pipe(Effect.scoped),
);

it.live("stops Claude Code's reply when the turn is stopped, and goes on in the same process", () =>
  Effect.gen(function* () {
    const words = "one two three four five six seven eight nine ten";
    const { url } = yield* startEmulator(
      [{ id: "reply", reply: [{ type: "text", text: words }] }],
      50,
    );
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Count." }] as const;

    const [counted, again] = yield* Effect.gen(function* () {
      const counted = yield* ask(first);
      const next = [...first, asSent(counted), { role: "user", content: "Count again." }] as const;
      // Stopped once the reply has begun, before it ends.
      const stopped = yield* Effect.forkChild(ask(next));
      yield* calls(url).pipe(
        Effect.filterOrFail((all) => all.length === 2),
        Effect.retry(Schedule.spaced(Duration.millis(20))),
      );
      yield* Effect.sleep(Duration.millis(150));
      yield* Fiber.interrupt(stopped);

      const again = yield* ask([
        ...next,
        { role: "user", content: `${stoppedNote}\n\nOnce more.` },
      ]);
      return [counted, again] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(again.text).toBe(words);
    expect(sessionOf(again)).toBe(sessionOf(counted));
    // Still the same process: Claude Code kept its own part of the stopped reply, which a new one,
    // resuming at the last reply Lumkin kept, would have left out.
    const roles = (yield* sent(url, 2)).filter(({ role }) => role !== "system");
    expect(roles.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    expect(roles[4]?.text).toContain("Once more.");
  }).pipe(Effect.scoped),
);

it.live("starts again at a tool call when a message comes while its tool runs", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(noteThenDone);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const done = yield* Effect.gen(function* () {
      const called = yield* ask(first, 1, [note]);
      return yield* ask(
        [
          ...first,
          asSent(called),
          answered(called, "Noted."),
          { role: "user", content: "And eggs." },
        ],
        1,
        [note],
      );
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(done.text).toBe("Done.");
    // Only the turn that goes on: the one left behind asks nothing more.
    expect(yield* calls(url)).toHaveLength(2);
    const request = (yield* sent(url, 1)).filter(({ role }) => role !== "system");
    expect(request.map(({ role }) => role)).toEqual(["user", "assistant", "tool", "user"]);
    expect(request[3]?.text).toBe("And eggs.");
  }).pipe(Effect.scoped),
);

it.live(
  "leaves out what Claude Code wrote for a call it was stopped at, once started again there",
  () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator(noteThenDone);
      const home = yield* withHome;
      const first = [system, { role: "user", content: "Note milk." }] as const;

      const [eggs, done] = yield* Effect.gen(function* () {
        const called = yield* ask(first, 1, [note]);
        const eggs = [
          ...first,
          asSent(called),
          answered(called, "Noted."),
          { role: "user", content: "And eggs." },
        ] as const;
        return [eggs, yield* ask(eggs, 1, [note])] as const;
      }).pipe(Effect.provide(ClaudeCodeAt(url, home)));
      yield* ask([...eggs, asSent(done), { role: "user", content: "Thanks." }], 1, [note]).pipe(
        Effect.provide(ClaudeCodeAt(url, home)),
      );

      const request = (yield* sent(url, (yield* calls(url)).length - 1)).filter(
        ({ role }) => role !== "system",
      );
      expect(request.map(({ role }) => role)).toEqual([
        "user",
        "assistant",
        "tool",
        "user",
        "assistant",
        "user",
      ]);
      expect(request[2]?.text).toBe("Noted.");
      expect(request.map(({ text }) => text).join("\n")).not.toContain("doesn't want to proceed");
    }).pipe(Effect.scoped),
);

const summarising = [
  {
    id: "summary",
    match: { textContains: "Summarise the thread above" },
    reply: [{ type: "text", text: "Summary." }],
  },
  { id: "reply", reply: [{ type: "text", text: "Hi." }] },
];

it.live("takes a summary aside, on a copy, leaving the conversation as it was", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(summarising);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Hello." }] as const;

    const [one, two, early, latest, three] = yield* Effect.gen(function* () {
      const one = yield* ask(first, 1, [note]);
      const upToOne = [...first, asSent(one)] as const;
      const two = yield* ask([...upToOne, { role: "user", content: "And?" }], 1, [note]);
      const upToTwo = [...upToOne, { role: "user", content: "And?" }, asSent(two)] as const;
      // Summaries of what came before the latest reply, and up to it.
      const early = yield* ask(
        [...upToOne, { role: "user", content: firstAsk }],
        1,
        [note],
        "none",
      );
      const latest = yield* ask(
        [...upToTwo, { role: "user", content: firstAsk }],
        1,
        [note],
        "none",
      );
      const three = yield* ask([...upToTwo, { role: "user", content: "More?" }], 1, [note]);
      return [one, two, early, latest, three] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect([early.text, latest.text]).toEqual(["Summary.", "Summary."]);
    expect(sessionOf(two)).toBe(sessionOf(one));
    expect(sessionOf(three)).toBe(sessionOf(one));
    expect(sessionOf(early)).not.toBe(sessionOf(one));
    expect(sessionOf(latest)).not.toBe(sessionOf(one));
    // The summaries had what came before them, from their copies, and the conversation never saw them.
    expect(
      (yield* sent(url, 2)).filter(({ role }) => role !== "system").map(({ text }) => text),
    ).toEqual(["Hello.", "Hi.", firstAsk]);
    expect(
      (yield* sent(url, 4)).filter(({ role }) => role !== "system").map(({ text }) => text),
    ).toEqual(["Hello.", "Hi.", "And?", "Hi.", "More?"]);
  }).pipe(Effect.scoped),
);

it.live("learns the plan model's context window from Claude Code", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(summarising);
    const home = yield* withHome;
    const plan = claudePlan({ model: "claude-opus-5-5" });
    const window = Effect.map(Model, ({ contextWindow }) => contextWindow).pipe(
      Effect.provide(plan),
      Effect.provideService(CurrentThread, 1),
    );

    const [before, after] = yield* Effect.gen(function* () {
      const before = yield* window;
      yield* ask([system, { role: "user", content: "Hello." }]);
      return [before, yield* window] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(before).toBeUndefined();
    expect(after).toBeGreaterThan(0);
  }).pipe(Effect.scoped),
);

it.live(
  "compacts a thread on the plan once its prompt is too long, and goes on from the summary",
  () =>
    Effect.gen(function* () {
      const sendText = (text: string) =>
        HttpClientRequest.post("/threads/main/messages").pipe(
          HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
          HttpClient.execute,
        );
      const turns = (count: number) =>
        HttpClient.get("/threads/main/events").pipe(
          Effect.flatMap((response) => response.json),
          Effect.flatMap(Schema.decodeUnknownEffect(Events)),
          Effect.map(({ events }) => events),
          Effect.filterOrFail(
            (events) =>
              events.at(-1)?.type === "turn-finished" &&
              events.filter(({ type }) => type === "turn-finished").length === count,
          ),
          Effect.retry(Schedule.spaced(Duration.millis(100))),
          Effect.timeout(Duration.seconds(30)),
        );

      yield* HttpClientRequest.post("/connections/claude").pipe(
        HttpClientRequest.bodyJsonUnsafe({}),
        HttpClient.execute,
      );
      yield* sendText("First.");
      yield* turns(1);
      yield* sendText("Second.");
      const events = yield* turns(2);

      expect(events.map(({ type }) => type)).toEqual([
        "input",
        "model-responded",
        "turn-finished",
        "input",
        "model-responded",
        "compacted",
        "model-responded",
        "turn-finished",
      ]);
      expect(events[5]?.data).toMatchObject({ summary: "Summary." });
      expect(events[6]?.data).toMatchObject({ content: [{ type: "text", text: "Hi." }] });
      expect(events.at(-1)?.data).toEqual({ reason: "done" });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Effect.gen(function* () {
          const { url } = yield* startEmulator([
            summarising[0],
            {
              id: "too-long",
              match: { textContains: "Second." },
              times: 1,
              error: {
                status: 400,
                message: "prompt is too long: 1000001 tokens > 1000000 maximum",
                type: "invalid_request_error",
              },
            },
            summarising[1],
          ]);
          return LumkinOnClaude(url, yield* withHome);
        }).pipe(Layer.unwrap),
      ),
    ),
);

it.live("gives Claude Code pictures and PDFs as themselves", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;
    // One red pixel. Claude Code reads a picture's size from its header.
    const picture = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0,
      0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 0, 0, 3, 1,
      1, 0, 201, 254, 146, 239, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]);
    const document = new TextEncoder().encode("a document");

    yield* ask([
      system,
      {
        role: "user",
        content: [
          { type: "text", text: "What are these?" },
          { type: "file", mediaType: "image/png", data: picture, fileName: "cat.png" },
          { type: "file", mediaType: "application/pdf", data: document },
        ],
      },
    ]).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    const told = (yield* calls(url))[0]?.messages.find(({ role }: any) => role === "user");

    expect(told?.parts.slice(0, 3)).toMatchObject([
      { type: "text", text: "What are these?" },
      { type: "file", mediaType: "image/png", bytes: picture.length },
      { type: "file", mediaType: "application/pdf", bytes: document.length },
    ]);
  }).pipe(Effect.scoped),
);
