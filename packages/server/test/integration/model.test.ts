import { expect, it } from "@effect/vitest";
import { Cause, Clock, Duration, Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { LanguageModel, Response, Tool, Toolkit } from "effect/ai";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { anthropic, classifyError, type Failure, Model, whole } from "#model/model.ts";
import { CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { updateSetting } from "#settings.ts";
import { toListeners } from "#updates.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";
import { startRecorder } from "./recorder.ts";

const describeFailure = (failure: Failure) =>
  failure.kind === "retry" && failure.after !== undefined
    ? { kind: failure.kind, after: Duration.toMillis(failure.after) }
    : { kind: failure.kind };

const fail = { kind: "fail" };
const retry = { kind: "retry" };

const cases = {
  "rate limited": [
    { status: 429, message: "Slow down.", headers: { "retry-after": "1" } },
    { ...retry, after: 1000 },
  ],
  "out of quota": [
    { status: 429, message: "No quota.", type: "insufficient_quota", code: "insufficient_quota" },
    fail,
  ],
  "server error": [
    { status: 500, message: "Oops.", headers: { "retry-after-ms": "1500" } },
    { ...retry, after: 1500 },
  ],
  overloaded: [{ status: 503, message: "Busy." }, retry],
  "request timeout": [{ status: 408, message: "Too slow." }, retry],
  conflict: [{ status: 409, message: "Conflict." }, retry],
  "prompt too long": [
    {
      status: 400,
      message: "Too long.",
      type: "invalid_request_error",
      code: "context_length_exceeded",
    },
    { kind: "overflow" },
  ],
  "refused by the safety check": [
    {
      status: 400,
      message: "Invalid prompt: your prompt was flagged.",
      type: "invalid_request_error",
      code: "invalid_prompt",
    },
    { kind: "refused" },
  ],
  "bad request": [{ status: 400, message: "Bad." }, fail],
  "bad key": [{ status: 401, message: "Who?" }, fail],
  "other client error": [{ status: 418, message: "Teapot." }, fail],
  "told not to retry": [
    { status: 500, message: "Oops.", headers: { "x-should-retry": "false" } },
    fail,
  ],
  "told to retry": [{ status: 400, message: "Bad.", headers: { "x-should-retry": "true" } }, retry],
} as const;

const anthropicCases = {
  "prompt too long": [
    {
      status: 400,
      message: "prompt is too long: 1000001 tokens > 1000000 maximum",
      type: "invalid_request_error",
    },
    { kind: "overflow" },
  ],
  overloaded: [{ status: 529, message: "Overloaded.", type: "overloaded_error" }, retry],
  "bad request": [{ status: 400, message: "Bad.", type: "invalid_request_error" }, fail],
} as const;

it.live("classifies failed calls", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([]);
    const now = yield* Clock.currentTimeMillis;
    const classify = (model: Layer.Layer<LanguageModel.LanguageModel>) =>
      LanguageModel.generateText({ prompt: "Hello." }).pipe(
        Effect.flip,
        Effect.provide(model),
        Effect.map((error) => describeFailure(classifyError(error, now))),
      );
    const results: Record<string, unknown> = {};

    for (const [name, [error]] of Object.entries(cases)) {
      yield* setRules(url, [{ id: "error", error }]);
      results[name] = yield* classify(emulatedModel(url));
    }
    for (const [name, [error]] of Object.entries(anthropicCases)) {
      yield* setRules(url, [{ id: "error", error }]);
      results[`anthropic: ${name}`] = yield* classify(
        anthropic({ model: "claude-x", apiKey: Redacted.make("test"), apiUrl: url }),
      );
    }
    results["unreachable"] = yield* classify(emulatedModel("http://127.0.0.1:1"));
    results["no reply in time"] = describeFailure(classifyError(new Cause.TimeoutError(), now));

    expect(results).toEqual({
      ...Object.fromEntries(Object.entries(cases).map(([name, [, expected]]) => [name, expected])),
      ...Object.fromEntries(
        Object.entries(anthropicCases).map(([name, [, expected]]) => [
          `anthropic: ${name}`,
          expected,
        ]),
      ),
      unreachable: retry,
      "no reply in time": retry,
    });
  }).pipe(Effect.scoped),
);

const reportedMidway = [
  [{ type: "error", code: "invalid_function_parameters", message: "Bad tool.", param: null }, fail],
  [{ code: "context_length_exceeded", message: "Too long." }, { kind: "overflow" }],
  [{ code: "invalid_prompt", message: "Your prompt was flagged." }, { kind: "refused" }],
  [{ type: "invalid_request_error", message: "Bad." }, fail],
  [{ code: "insufficient_quota", message: "No quota." }, fail],
  [{ code: "server_error", message: "Oops." }, retry],
  [{ type: "overloaded_error", message: "Busy." }, retry],
  [{ type: "error", code: null, message: "Oops.", param: null }, retry],
  ["Something else", retry],
] as const;

it.live("fails when the provider reports an error partway through its answer", () =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const failures = yield* Effect.forEach(reportedMidway, ([error]) =>
      whole(
        Stream.make(
          Response.makePart("text-start", { id: "1" }),
          Response.makePart("text-delta", { id: "1", delta: "So" }),
          Response.makePart("error", { error }),
        ),
      ).pipe(
        Effect.flip,
        Effect.map((failure) => describeFailure(classifyError(failure, now))),
      ),
    );

    expect(failures).toEqual(reportedMidway.map(([, expected]) => expected));
  }),
);

it.live("asks the model connected, at the address given, which may need no key", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const { connect } = yield* OpenAiApi;
    const { current } = yield* Models;

    expect(Option.isNone(yield* current)).toBe(true);

    yield* connect({ url: `${url}/v1/` });
    const connected = Option.getOrThrow(yield* current).layer;
    const [reply, model] = yield* Effect.all([
      LanguageModel.generateText({ prompt: "Hello." }),
      Effect.map(Model, ({ provider, model, contextWindow }) => ({
        provider,
        model,
        contextWindow,
      })),
    ]).pipe(Effect.provide(connected), Effect.provideService(CurrentThread, "thread"));

    expect(reply.text).toBe("Hi.");
    expect((yield* calls(url))[0]).toMatchObject({ path: "/v1/responses" });
    expect(model).toEqual({ provider: "openai", model: "gpt-6.2-sol", contextWindow: 500_000 });
  }).pipe(Effect.scoped, Effect.provide(inNewDataDirectory(ServerDatabase))),
);

it.live("asks Anthropic's model with a key, at the address given", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const { connect } = yield* AnthropicApi;
    const { current } = yield* Models;

    yield* connect({ url: `${url}/`, key: Redacted.make("sk-ant-test") });
    const connected = Option.getOrThrow(yield* current).layer;
    const [reply, model] = yield* Effect.all([
      LanguageModel.generateText({ prompt: "Hello." }),
      Effect.map(Model, ({ provider, model, contextWindow }) => ({
        provider,
        model,
        contextWindow,
      })),
    ]).pipe(Effect.provide(connected), Effect.provideService(CurrentThread, "thread"));

    expect(reply.text).toBe("Hi.");
    expect((yield* calls(url))[0]).toMatchObject({
      path: "/v1/messages",
      model: "claude-sonnet-5-6",
    });
    expect(model).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-5-6",
      contextWindow: 1_000_000,
    });
  }).pipe(Effect.scoped, Effect.provide(inNewDataDirectory(ServerDatabase))),
);

it.live("keeps a thread's requests together with an OpenAI key too", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const recorder = yield* startRecorder(url);
    const { connect } = yield* OpenAiApi;
    const { current } = yield* Models;

    yield* connect({ url: `${recorder.url}/v1`, key: Redacted.make("sk-test") });
    const { layer } = Option.getOrThrow(yield* current);

    for (const thread of ["one", "two"]) {
      yield* LanguageModel.generateText({ prompt: "Hello." }).pipe(
        Effect.provide(layer),
        Effect.provideService(CurrentThread, thread),
      );
    }

    expect(recorder.requests.map(({ headers }) => headers["session-id"])).toEqual(["one", "two"]);
    expect(recorder.requests.map(({ headers }) => headers["authorization"])).toEqual([
      "Bearer sk-test",
      "Bearer sk-test",
    ]);
  }).pipe(Effect.scoped, Effect.provide(inNewDataDirectory(ServerDatabase))),
);

it.live("streams every request to OpenAI, as the ChatGPT plan takes no other kind", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "lunch", reply: [{ type: "object", value: { lunch: "soup" } }] },
    ]);
    const recorder = yield* startRecorder(url);

    const { value, usage } = yield* LanguageModel.generateObject({
      prompt: "What's for lunch?",
      schema: Schema.Struct({ lunch: Schema.String }),
    }).pipe(Effect.provide(emulatedModel(recorder.url)));

    expect(value).toEqual({ lunch: "soup" });
    expect(usage.outputTokens.total).toBeGreaterThan(0);
    expect(recorder.requests.map(({ body }) => body)).toEqual([
      expect.objectContaining({ stream: true, store: false }),
    ]);
  }).pipe(Effect.scoped),
);

it.live("has Anthropic keep the instructions and tools for the next thread", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const recorder = yield* startRecorder(url);
    const note = Tool.make("note", { parameters: Schema.Struct({ text: Schema.String }) });

    yield* LanguageModel.streamText({
      prompt: [
        { role: "system", content: "Be brief." },
        { role: "system", content: "This thread is about lunch." },
        { role: "user", content: "Hello." },
      ],
      toolkit: Toolkit.make(note),
      disableToolCallResolution: true,
    }).pipe(
      Stream.runDrain,
      Effect.provide(
        anthropic({
          model: "claude-opus-5-5",
          apiKey: Redacted.make("test"),
          apiUrl: recorder.url,
        }),
      ),
    );

    expect(recorder.requests.map(({ body }) => body)).toEqual([
      expect.objectContaining({
        cache_control: { type: "ephemeral" },
        system: [
          expect.objectContaining({ text: "Be brief.", cache_control: { type: "ephemeral" } }),
          expect.objectContaining({ text: "This thread is about lunch.", cache_control: null }),
        ],
      }),
    ]);
  }).pipe(Effect.scoped),
);

const askedOf = (model: string) =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const recorder = yield* startRecorder(url);
    const note = Tool.make("note", { parameters: Schema.Struct({ text: Schema.String }) });

    yield* LanguageModel.streamText({
      prompt: "Hello.",
      toolkit: Toolkit.make(note),
      disableToolCallResolution: true,
    }).pipe(
      Stream.runDrain,
      Effect.provide(anthropic({ model, apiKey: Redacted.make("test"), apiUrl: recorder.url })),
    );

    return recorder.requests[0];
  }).pipe(Effect.scoped);

it.live("has Claude carry on when what came before its thinking has changed", () =>
  Effect.gen(function* () {
    const controlled = "thinking-binding-controls-2026-08-01";

    for (const model of ["claude-opus-5-5", "claude-sonnet-5-6"]) {
      const asked = yield* askedOf(model);

      expect(asked?.headers["anthropic-beta"]).toContain(controlled);
      expect(asked?.body).toMatchObject({
        thinking: {
          type: "adaptive",
          block_binding: { prefix_mismatch_behavior: "drop_block" },
        },
      });
    }

    for (const model of ["claude-opus-5", "claude-haiku-4-5-20251001"]) {
      const asked = yield* askedOf(model);

      expect(asked?.headers["anthropic-beta"] ?? "").not.toContain(controlled);
      expect(asked?.body).not.toHaveProperty("thinking");
    }
  }),
);

it.live("offers Claude more tools than it takes in strict mode", () =>
  Effect.gen(function* () {
    const asked = yield* askedOf("claude-opus-5-5");

    expect(asked?.body).toMatchObject({ tools: [{ name: "note", strict: false }] });
  }),
);

it.live(
  "starts OpenAI's model at low effort and Anthropic's at medium, unless asked otherwise",
  () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);
      const recorder = yield* startRecorder(url);
      const openAi = yield* OpenAiApi;
      const claude = yield* AnthropicApi;
      const { current } = yield* Models;
      const ask = Effect.gen(function* () {
        yield* LanguageModel.streamText({ prompt: "Hello." }).pipe(
          Stream.runDrain,
          Effect.provide(Option.getOrThrow(yield* current).layer),
          Effect.provideService(CurrentThread, "thread"),
        );

        return recorder.requests.at(-1)?.body;
      });

      yield* openAi.connect({ url: `${recorder.url}/v1`, key: Redacted.make("sk-test") });
      yield* claude.connect({ url: recorder.url, key: Redacted.make("sk-ant-test") });

      yield* updateSetting("model.provider", "openai_api");
      expect(yield* ask).toMatchObject({ model: "gpt-6.2-sol", reasoning: { effort: "low" } });
      yield* updateSetting("model.reasoning_effort", "high");
      expect(yield* ask).toMatchObject({ model: "gpt-6.2-sol", reasoning: { effort: "high" } });

      yield* updateSetting("model.provider", "anthropic_api");
      expect(yield* ask).toMatchObject({
        model: "claude-sonnet-5-6",
        output_config: { effort: "medium" },
      });
      yield* updateSetting("model.name", "claude-opus-5-6");
      expect(yield* ask).not.toHaveProperty("output_config");
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(inNewDataDirectory(ServerDatabase), toListeners)),
    ),
);

it.live("gives Claude a note partway through a thread without changing what came before it", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const recorder = yield* startRecorder(url);
    const before = [
      { role: "system", content: "Be brief." },
      { role: "user", content: "Hello." },
      { role: "assistant", content: "Hi." },
      { role: "user", content: "What's on today?" },
    ] as const;
    const noted = [...before, { role: "system", content: "Your tools have changed." }] as const;
    const after = [
      ...noted,
      { role: "assistant", content: "Nothing." },
      { role: "user", content: "And tomorrow?" },
    ] as const;

    for (const prompt of [before, noted, after]) {
      yield* LanguageModel.streamText({ prompt }).pipe(
        Stream.runDrain,
        Effect.provide(
          anthropic({
            model: "claude-sonnet-5-6",
            apiKey: Redacted.make("test"),
            apiUrl: recorder.url,
          }),
        ),
      );
    }

    const Sent = Schema.Struct({
      system: Schema.Array(Schema.Struct({ text: Schema.String })),
      messages: Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.Json })),
    });
    const [first, second, third] = yield* Effect.forEach(recorder.requests, ({ body }) =>
      Schema.decodeUnknownEffect(Sent)(body),
    );

    expect(second?.system).toEqual(first?.system);
    expect(third?.system).toEqual(first?.system);
    expect(second?.messages.slice(0, 3)).toEqual(first?.messages);
    expect(second?.messages[3]?.role).toBe("system");
    expect(third?.messages.slice(0, 4)).toEqual(second?.messages);
  }).pipe(Effect.scoped),
);
