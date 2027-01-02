import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Ref,
  Schedule,
  Schema,
} from "effect";
import { LanguageModel, Prompt, Tool, Toolkit } from "effect/ai";
import { HttpClient, HttpClientRequest, HttpServer } from "effect/http";
import { TestClock } from "effect/testing";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { readEvents } from "#thread/events.ts";
import { mainThread } from "#thread/threads.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { Places } from "#files/places.ts";
import { ModelKeys } from "#connections/model-keys.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Member } from "#member/member.ts";
import { Database } from "#database/database.ts";
import * as LocalFiles from "#files/local.ts";
import { Models } from "#model/models.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { Online } from "#machines/online.ts";
import { NoSnapshots } from "./local-workspaces.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { ClaudeConversations, claudePlan } from "#claude-code/model.ts";
import { CurrentThread } from "#model/model.ts";
import { classifyError, Model, whole } from "#model/model.ts";
import { firstAsk } from "#thread/compaction.ts";
import { stoppedNote } from "#prompt/texts.ts";
import {
  AsJson,
  collect,
  Collector,
  everythingIn,
  sendingTo,
  spansIn,
  valueOf,
} from "./collector.ts";
import { afterFirstMessage } from "./after-first-message.ts";
import { calls, setRules, startEmulator } from "./emulator.ts";
import {
  LocalGoogle,
  BundledClaudeCode,
  ServerCalendars,
  ServerNooks,
  inNewDataDirectory,
  NewWorkspace,
  ServerConnectors,
  ServerSearch,
  ServerEmbedding,
  ServerTranscription,
  channelsWith,
  Servers,
} from "./new-database.ts";
import { Telegram } from "#telegram/telegram.ts";
import { ServerForOne } from "./one-person.ts";

const ClaudeCodeAt = (
  url: string,
  home: string,
  auth: Record<string, string> = { ANTHROPIC_API_KEY: "test" },
) =>
  ClaudeConversations.layer({ ...auth, ANTHROPIC_BASE_URL: url }).pipe(
    Layer.provide(Layer.fresh(BundledClaudeCode)),
    Layer.provide(Layer.succeed(Member, { id: "someone", folder: home })),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          HOME: home,
          PATH: process.env["PATH"],
          LUMKIN_DATA_DIR: home,
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

const note = Tool.make("notes__add_one", {
  description: "Keeps a note.",
  parameters: Schema.Struct({ text: Schema.String }),
});

const ask = (
  messages: ReadonlyArray<Prompt.MessageEncoded>,
  thread = "thread",
  tools: ReadonlyArray<typeof note> = [],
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

const declined = (reply: LanguageModel.GenerateTextResponse<any>) =>
  answered(reply, "The owner said no.", true);

const markOf = (reply: LanguageModel.GenerateTextResponse<any>) =>
  reply.content.find((part) => part.type === "text")?.metadata["claudeCode"];

const sessionOf = (reply: LanguageModel.GenerateTextResponse<any>) => {
  const mark = markOf(reply);
  return typeof mark === "object" && mark !== null && "session" in mark ? mark.session : undefined;
};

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
      thread: "thread",
    });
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

    const restarted = yield* ask([
      ...first,
      asSent(reply),
      { role: "user", content: "And now?" },
      asSent(again),
      { role: "user", content: "One more." },
    ]).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(sessionOf(again)).toBe(sessionOf(reply));
    expect(sessionOf(restarted)).toBe(sessionOf(reply));
    expect((yield* sent(url, 2)).filter(({ role }) => role !== "system")).toEqual([
      { role: "user", text: "Hello." },
      { role: "assistant", text: "Hi." },
      { role: "user", text: "And now?" },
      { role: "assistant", text: "Hi." },
      { role: "user", text: "One more." },
    ]);
  }).pipe(Effect.scoped),
);

it.live("starts a new session with the thread's history when Claude Code has lost its own", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;
    const fs = yield* FileSystem.FileSystem;
    const first = [system, { role: "user", content: "Hello." }] as const;
    const reply = yield* ask(first).pipe(Effect.provide(ClaudeCodeAt(url, home)));
    const saved = `${home}/claude-code/config/projects`;
    const [folder = ""] = yield* fs.readDirectory(saved);
    const file = `${saved}/${folder}/${JSON.stringify(sessionOf(reply)).slice(1, -1)}.jsonl`;
    const next = [...first, asSent(reply), { role: "user", content: "And now?" }] as const;
    const lines = (yield* fs.readFileString(file)).split("\n");
    const answeredAt = lines.findIndex((line) => line.includes('"type":"assistant"'));
    const goneOn = Effect.fnUntraced(function* () {
      const before = (yield* calls(url)).length;
      const again = yield* ask(next).pipe(Effect.provide(ClaudeCodeAt(url, home)));

      expect(again.text).toBe("Hi.");
      expect(sessionOf(again)).not.toBe(sessionOf(reply));
      expect(yield* calls(url)).toHaveLength(before + 1);
      const told = (yield* sent(url, before)).filter(({ role }) => role === "user");

      expect(told).toHaveLength(1);
      expect(told[0]?.text).toMatch(
        /<user>\nHello.\n<\/user>\n<assistant>\nHi.\n<\/assistant>[\s\S]*And now\?$/,
      );
    });

    yield* fs.writeFileString(file, `${lines.slice(0, answeredAt).join("\n")}\n`);
    yield* goneOn();
    yield* fs.remove(saved, { recursive: true });
    yield* goneOn();
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.live("tells Claude Code what it never saw as the conversation before", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;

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
      "two",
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

    const [one, two] = yield* Effect.all([ask(hello, "one"), ask(hello, "two")], {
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
        const reply = yield* ask(hello, "one");
        const inThread = yield* ask(
          [...hello, asSent(reply), { role: "user", content: "In the thread." }],
          "two",
        );
        const inMain = yield* ask(
          [...hello, asSent(reply), { role: "user", content: "In main." }],
          "one",
        );
        return [reply, inThread, inMain] as const;
      }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

      const again = yield* ask(
        [
          ...hello,
          asSent(reply),
          { role: "user", content: "In the thread." },
          asSent(inThread),
          { role: "user", content: "Once more." },
        ],
        "two",
      ).pipe(Effect.provide(ClaudeCodeAt(url, home)));

      expect(sessionOf(inThread)).not.toBe(sessionOf(reply));
      expect(sessionOf(inMain)).toBe(sessionOf(reply));
      expect(sessionOf(again)).toBe(sessionOf(inThread));

      const told = (index: number) =>
        Effect.map(sent(url, index), (messages) =>
          messages.filter(({ role }) => role !== "system"),
        );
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

    const reply = yield* ask(hello, "one").pipe(Effect.provide(ClaudeCodeAt(url, home)));
    const next = yield* ask(
      [...hello, markedBeforeThreads(asSent(reply)), { role: "user", content: "And now?" }],
      "one",
    ).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(sessionOf(next)).not.toBe(sessionOf(reply));
    expect((yield* sent(url, 1)).filter(({ role }) => role !== "system")).toEqual([
      { role: "user", text: "Hello." },
      { role: "assistant", text: "Hi." },
      { role: "user", text: "And now?" },
    ]);
  }).pipe(Effect.scoped),
);

const LumkinOnClaude = (
  url: string,
  home: string,
  auth: Record<string, string> = { ANTHROPIC_API_KEY: "test" },
) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Layer.merge(ServerForOne, Workers).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide([NewWorkspace, inProcess, toListeners, toWorkers]),
        Layer.provideMerge(
          inNewDataDirectory(
            Layer.mergeAll(
              ServerConnectors.pipe(
                Layer.provideMerge(Models.layer),
                Layer.provide(ClaudeConversations.layer({ ...auth, ANTHROPIC_BASE_URL: url })),
                Layer.provideMerge(
                  Layer.mergeAll(
                    ChatGpt.layer,
                    OpenAiApi.layer,
                    ModelKeys.layer,
                    AnthropicApi.layer,
                    ClaudePlan.layer,
                    ServerSearch,
                    Online.layerMemory,
                    NoSnapshots,
                    ServerEmbedding,
                    ServerTranscription,
                    Places.layer,
                    channelsWith(Telegram.layer),
                    ServerCalendars,
                    ServerNooks,
                    Servers.pipe(Layer.provideMerge(LocalGoogle)),
                    Layer.fresh(BundledClaudeCode),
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
    Layer.provide(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ HOME: home }), {
        asPrimary: true,
      }),
    ),
  );

const eventsIn = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) =>
    afterFirstMessage(events.filter(({ type }) => type !== "instructions")),
  );

const log = Effect.flatMap(mainThread(), eventsIn);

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
    const events = yield* log.pipe(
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
      { type: "tool_call", name: "mcp__lumkin__notes__add_one", arguments: { text: "milk" } },
    ],
  },
];

it.live("labels a reply on the plan with its model and tokens, without the words", () =>
  Effect.gen(function* () {
    const envelopes = yield* collect;
    const { url } = yield* startEmulator([
      { id: "reply", reply: [{ type: "text", text: "Said-by-Claude." }] },
    ]);
    const home = yield* withHome;
    const reply = yield* HttpServer.addressFormattedWith((endpoint) =>
      ask([system, { role: "user", content: "Said-by-me." }]).pipe(
        Effect.provide(
          ClaudeCodeAt(url, home).pipe(
            Layer.provideMerge(AsJson.pipe(Layer.provide(sendingTo(endpoint)))),
          ),
        ),
      ),
    );

    const received = yield* Ref.get(envelopes);
    const chat = (yield* spansIn(received)).find(({ name }) => name === "LanguageModel.streamText");
    const label = (key: string) => valueOf(chat?.attributes ?? [], `gen_ai.${key}`);

    expect(reply.text).toBe("Said-by-Claude.");
    expect(label("provider.name")).toBe("anthropic");
    expect(label("operation.name")).toBe("chat");
    expect(label("request.model")).toBe("claude-opus-5-5");
    expect(label("response.id")).toBeDefined();
    expect(label("usage.input_tokens")).toBe(String(reply.usage.inputTokens.total));
    expect(label("usage.output_tokens")).toBe(String(reply.usage.outputTokens.total));
    expect(everythingIn(received)).not.toMatch(/Said-by/);
  }).pipe(Effect.scoped, Effect.provide(Collector)),
);

it.live("asks Claude itself whether the plan has a model, not a list", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "check", match: { textContains: "Say ok." }, reply: [{ type: "text", text: "Ok." }] },
    ]);

    const [unlisted, refused] = yield* Effect.gen(function* () {
      yield* Effect.flatMap(ClaudePlan, ({ connect }) => connect({}));
      const { check } = yield* Models;
      const unlisted = yield* Effect.exit(check("claude-opus-9-9", undefined));
      yield* setRules(url, [
        {
          id: "missing",
          error: { status: 404, message: "model: claude-opus-0-0", type: "not_found_error" },
        },
      ]);
      return [unlisted, yield* Effect.flip(check("claude-opus-0-0", undefined))] as const;
    }).pipe(Effect.provide(LumkinOnClaude(url, yield* withHome)));

    expect(Exit.isSuccess(unlisted)).toBe(true);
    expect(refused).toContain("claude-opus-0-0 didn't answer");
    expect((yield* calls(url))[0]).toMatchObject({ model: "claude-opus-9-9" });
  }).pipe(Effect.scoped),
);

it.live("stops at Claude's call to a Lumkin tool, and carries the turn on with its result", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(noteThenDone);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const [called, done] = yield* Effect.gen(function* () {
      const called = yield* ask(first, "one", [note]);
      const done = yield* ask([...first, asSent(called), answered(called, "Noted.")], "one", [
        note,
      ]);
      return [called, done] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(called.finishReason).toBe("tool-calls");
    expect(called.toolCalls.map(({ name, params }) => ({ name, params }))).toEqual([
      { name: "notes__add_one", params: { text: "milk" } },
    ]);
    expect(done.text).toBe("Done.");
    expect(sessionOf(done)).toBe(sessionOf(called));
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

    const called = yield* ask(first, "one", [note]).pipe(Effect.provide(ClaudeCodeAt(url, home)));
    const done = yield* ask([...first, asSent(called), answered(called, "Noted.")], "one", [
      note,
    ]).pipe(Effect.provide(ClaudeCodeAt(url, home)));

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
          {
            type: "tool_call",
            name: "mcp__lumkin__notes__add_one",
            arguments: { text: "weather" },
          },
        ],
      },
      ...noteThenDone,
    ]);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const done = yield* Effect.gen(function* () {
      const noted = yield* ask(first, "one", [note]);
      const upToNoted = [
        ...first,
        asSent(noted),
        answered(noted, "Noted."),
        { role: "user", content: "Weather?" },
      ] as const;
      const searching = yield* ask(upToNoted, "one", [note]);
      yield* TestClock.adjust(Duration.minutes(5));
      yield* TestClock.withLive(Effect.sleep(Duration.seconds(1)));
      return yield* ask([...upToNoted, asSent(searching), declined(searching)], "one", [note]);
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
    const events = yield* log.pipe(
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

const say = (text: string) =>
  HttpClientRequest.post("/threads/main/messages").pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
    HttpClient.execute,
  );

const afterTurns = (turns: number) =>
  log.pipe(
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
            error: { reason: "QuotaExhaustedError", resetAt: resets * 1000 },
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
              reason: "AuthenticationError",
            },
          },
        },
        { type: "turn-finished", data: { reason: "failed" } },
      ]);
    }).pipe(Effect.provide(LumkinOnClaude(url, yield* withHome, onPlan)));
  }).pipe(Effect.scoped),
);

it.live("forgets a reply Claude Code was cut off at, and goes on in the same session", () =>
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
      const stopped = yield* Effect.forkChild(ask(next));
      yield* calls(url).pipe(
        Effect.filterOrFail((all) => all.length === 2),
        Effect.retry(Schedule.spaced(Duration.millis(20))),
      );
      yield* Effect.sleep(Duration.millis(150));
      yield* Fiber.interrupt(stopped);

      const again = yield* ask([
        ...next,
        { role: "user", content: `<stopped>\n${stoppedNote}\n</stopped>\n\nOnce more.` },
      ]);
      return [counted, again] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(again.text).toBe(words);
    expect(sessionOf(again)).toBe(sessionOf(counted));
    const roles = (yield* sent(url, 2)).filter(({ role }) => role !== "system");
    expect(roles.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
    expect(roles[2]?.text.match(/Count again\./gu)).toHaveLength(1);
    expect(roles[2]?.text).toContain("Once more.");
  }).pipe(Effect.scoped),
);

it.live("starts again at a tool call when a message comes while its tool runs", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(noteThenDone);
    const home = yield* withHome;
    const first = [system, { role: "user", content: "Note milk." }] as const;

    const done = yield* Effect.gen(function* () {
      const called = yield* ask(first, "one", [note]);
      return yield* ask(
        [
          ...first,
          asSent(called),
          answered(called, "Noted."),
          { role: "user", content: "And eggs." },
        ],
        "one",
        [note],
      );
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect(done.text).toBe("Done.");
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
        const called = yield* ask(first, "one", [note]);
        const eggs = [
          ...first,
          asSent(called),
          answered(called, "Noted."),
          { role: "user", content: "And eggs." },
        ] as const;
        return [eggs, yield* ask(eggs, "one", [note])] as const;
      }).pipe(Effect.provide(ClaudeCodeAt(url, home)));
      yield* ask([...eggs, asSent(done), { role: "user", content: "Thanks." }], "one", [note]).pipe(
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
      const one = yield* ask(first, "one", [note]);
      const upToOne = [...first, asSent(one)] as const;
      const two = yield* ask([...upToOne, { role: "user", content: "And?" }], "one", [note]);
      const upToTwo = [...upToOne, { role: "user", content: "And?" }, asSent(two)] as const;
      const early = yield* ask(
        [...upToOne, { role: "user", content: firstAsk }],
        "one",
        [note],
        "none",
      );
      const latest = yield* ask(
        [...upToTwo, { role: "user", content: firstAsk }],
        "one",
        [note],
        "none",
      );
      const three = yield* ask([...upToTwo, { role: "user", content: "More?" }], "one", [note]);
      return [one, two, early, latest, three] as const;
    }).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    expect([early.text, latest.text]).toEqual(["Summary.", "Summary."]);
    expect(sessionOf(two)).toBe(sessionOf(one));
    expect(sessionOf(three)).toBe(sessionOf(one));
    expect(sessionOf(early)).not.toBe(sessionOf(one));
    expect(sessionOf(latest)).not.toBe(sessionOf(one));
    expect(
      (yield* sent(url, 2)).filter(({ role }) => role !== "system").map(({ text }) => text),
    ).toEqual(["Hello.", "Hi.", firstAsk]);
    expect(
      (yield* sent(url, 4)).filter(({ role }) => role !== "system").map(({ text }) => text),
    ).toEqual(["Hello.", "Hi.", "And?", "Hi.", "More?"]);
  }).pipe(Effect.scoped),
);

const asking = LanguageModel.generateObject({
  prompt: Prompt.make([system, { role: "user", content: "Mei likes tea." }]),
  schema: Schema.Struct({ text: Schema.String, until: Schema.NullOr(Schema.String) }),
}).pipe(
  Effect.provide(claudePlan({ model: "claude-opus-5-5" })),
  Effect.provideService(CurrentThread, "thread"),
);

it.live("fills in the fields it's asked for", () =>
  Effect.gen(function* () {
    const filledIn = { text: "Mei likes tea.", until: null };
    const { url } = yield* startEmulator([
      {
        id: "fields",
        reply: [{ type: "tool_call", name: "StructuredOutput", arguments: filledIn }],
      },
    ]);
    const { value, usage } = yield* asking.pipe(Effect.provide(ClaudeCodeAt(url, yield* withHome)));

    expect(value).toEqual(filledIn);
    expect(usage.inputTokens.total).toBeGreaterThan(0);
    expect(yield* calls(url)).toHaveLength(1);
    const [instructions, message] = yield* sent(url, 0);
    expect(instructions?.text).toContain("Keep replies short.");
    expect(message?.text).toBe("Mei likes tea.");
  }).pipe(Effect.scoped),
);

it.live("fails when the fields never come", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "words", reply: [{ type: "text", text: "Mei likes tea." }] },
    ]);
    const error = yield* Effect.flip(
      asking.pipe(Effect.provide(ClaudeCodeAt(url, yield* withHome))),
    );

    expect(error).toMatchObject({ _tag: "AiError" });
  }).pipe(Effect.scoped),
);

it.live("learns the plan model's context window from Claude Code", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(summarising);
    const home = yield* withHome;
    const plan = claudePlan({ model: "claude-opus-5-5" });
    const window = Effect.map(Model, ({ contextWindow }) => contextWindow).pipe(
      Effect.provide(plan),
      Effect.provideService(CurrentThread, "thread"),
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
        log.pipe(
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

const refusing = (words: string, times?: number) => ({
  id: `refused: ${words}`,
  match: { textContains: words },
  ...(times === undefined ? {} : { times }),
  reply: [{ type: "text", text: "Half a rep" }],
  finish: "refusal",
});

it.live("answers from the latest messages on the plan when Claude refuses, or moves on", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      summarising[0],
      refusing("Second.", 1),
      refusing("Forbidden words."),
      refusing("stopped by a safety classifier"),
      summarising[1],
    ]);

    yield* Effect.gen(function* () {
      const say = (text: string, count: number) =>
        HttpClientRequest.post("/threads/main/messages").pipe(
          HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
          HttpClient.execute,
          Effect.andThen(
            log.pipe(
              Effect.filterOrFail(
                (events) =>
                  events.at(-1)?.type === "turn-finished" &&
                  events.filter(({ type }) => type === "turn-finished").length === count,
              ),
              Effect.retry(Schedule.spaced(Duration.millis(100))),
              Effect.timeout(Duration.seconds(30)),
            ),
          ),
        );

      yield* HttpClientRequest.post("/connections/claude").pipe(
        HttpClientRequest.bodyJsonUnsafe({}),
        HttpClient.execute,
      );
      yield* say("First.", 1);
      const second = yield* say("Second.", 2);

      expect(second.map(({ type }) => type).slice(3)).toEqual([
        "input",
        "model-responded",
        "compacted",
        "model-responded",
        "turn-finished",
      ]);
      expect(second[4]?.data).toMatchObject({
        content: [],
        error: { reason: "ContentPolicyError" },
      });
      expect(second[6]?.data).toMatchObject({ content: [{ type: "text", text: "Hi." }] });

      const third = yield* say("Forbidden words.", 3);

      expect(third.at(-1)?.data).toEqual({ reason: "failed" });

      const fourth = yield* say("Something else.", 4);

      expect(fourth.at(-1)?.data).toEqual({ reason: "done" });
    }).pipe(Effect.provide(LumkinOnClaude(url, yield* withHome)));

    const last = JSON.stringify((yield* calls(url)).at(-1)?.messages);

    expect(last).toContain("Something else.");
    expect(last).not.toContain("Forbidden words.");
  }).pipe(Effect.scoped),
);

const picture = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0,
  0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 0, 0, 3, 1, 1, 0,
  201, 254, 146, 239, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

it.live("gives Claude Code pictures and PDFs as themselves", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;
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

it.live("shows Claude Code the pictures from before a session it never saw", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const home = yield* withHome;

    yield* ask([
      system,
      {
        role: "user",
        content: [
          { type: "text", text: "This is Tom." },
          { type: "file", mediaType: "image/png", data: picture },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "Hello, Tom." }] },
      { role: "user", content: "What color is he?" },
    ]).pipe(Effect.provide(ClaudeCodeAt(url, home)));

    const told = (yield* calls(url))[0]?.messages.find(({ role }: any) => role === "user");

    expect(told?.parts.slice(0, 3)).toMatchObject([
      { type: "text", text: expect.stringMatching(/<user>\nThis is Tom.\n<\/user>$/) },
      { type: "file", mediaType: "image/png", bytes: picture.length },
      {
        type: "text",
        text: expect.stringMatching(
          /^<assistant>\nHello, Tom.\n<\/assistant>\n<\/conversation-checkpoint>\n\nWhat color is he\?\n?$/,
        ),
      },
    ]);
  }).pipe(Effect.scoped),
);
