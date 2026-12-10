import { expect, it } from "@effect/vitest";
import { Cause, Clock, Duration, Effect, Layer, Option, Redacted } from "effect";
import { LanguageModel } from "effect/ai";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { anthropic, classifyError, type Failure, Model } from "#model/model.ts";
import { CurrentThread } from "#claude-code/model.ts";
import { Models } from "#model/models.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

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
  "bad request": [{ status: 400, message: "Bad." }, fail],
  "bad key": [{ status: 401, message: "Who?" }, fail],
  "other client error": [{ status: 418, message: "Teapot." }, fail],
  "told not to retry": [
    { status: 500, message: "Oops.", headers: { "x-should-retry": "false" } },
    fail,
  ],
  "told to retry": [{ status: 400, message: "Bad.", headers: { "x-should-retry": "true" } }, retry],
} as const;

/** Anthropic says some things differently. */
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
    // Nothing listens on port 1.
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
    ]).pipe(Effect.provide(connected), Effect.provideService(CurrentThread, 1));

    expect(reply.text).toBe("Hi.");
    // Without the trailing slash, or the path would have two.
    expect((yield* calls(url))[0]).toMatchObject({ path: "/v1/responses" });
    // Lumkin's default model, which it knows.
    expect(model).toEqual({ provider: "openai", model: "gpt-6.2-sol", contextWindow: 500_000 });
  }).pipe(
    Effect.scoped,
    // Where the connections are kept.
    Effect.provide(inNewDataDirectory(ServerDatabase)),
  ),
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
    ]).pipe(Effect.provide(connected), Effect.provideService(CurrentThread, 1));

    expect(reply.text).toBe("Hi.");
    // Without the trailing slash, or the path would have two.
    expect((yield* calls(url))[0]).toMatchObject({
      path: "/v1/messages",
      model: "claude-opus-5-5",
    });
    // Lumkin's default Anthropic model, which it knows.
    expect(model).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
      contextWindow: 1_000_000,
    });
  }).pipe(Effect.scoped, Effect.provide(inNewDataDirectory(ServerDatabase))),
);
