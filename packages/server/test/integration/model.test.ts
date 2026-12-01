import { expect, it } from "@effect/vitest";
import { Cause, Clock, ConfigProvider, Duration, Effect, Layer } from "effect";
import { LanguageModel } from "effect/ai";

import { classifyError, type Failure, ModelFromConfig } from "#model/model.ts";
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

it.live("classifies failed calls", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([]);
    const now = yield* Clock.currentTimeMillis;
    const classify = (model: ReturnType<typeof emulatedModel>) =>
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
    // Nothing listens on port 1.
    results["unreachable"] = yield* classify(emulatedModel("http://127.0.0.1:1"));
    results["no reply in time"] = describeFailure(classifyError(new Cause.TimeoutError(), now));

    expect(results).toEqual({
      ...Object.fromEntries(Object.entries(cases).map(([name, [, expected]]) => [name, expected])),
      unreachable: retry,
      "no reply in time": retry,
    });
  }).pipe(Effect.scoped),
);

it.live("sends requests to OPENAI_BASE_URL, which needs no key", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([{ id: "reply", reply: [{ type: "text", text: "Hi." }] }]);
    const fromConfig = (settings: Record<string, string>) =>
      ModelFromConfig.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
      );
    const reply = yield* LanguageModel.generateText({ prompt: "Hello." }).pipe(
      Effect.provide(fromConfig({ LUMKIN_MODEL: "openai/gpt-x", OPENAI_BASE_URL: `${url}/v1/` })),
    );

    expect(reply.text).toBe("Hi.");
    expect((yield* calls(url))[0]).toMatchObject({ path: "/v1/responses" });
    // Without a base URL, OpenAI itself needs the key.
    const missing = yield* Effect.flip(Layer.build(fromConfig({ LUMKIN_MODEL: "openai/gpt-x" })));
    expect(String(missing)).toContain("OPENAI_API_KEY");
  }).pipe(
    Effect.scoped,
    // Where signing in to ChatGPT is kept, which a model may use.
    Effect.provide(inNewDataDirectory(ServerDatabase)),
  ),
);
