import { createServer, type IncomingHttpHeaders } from "node:http";

import { expect, it } from "@effect/vitest";
import { Cause, Clock, Duration, Effect } from "effect";
import { LanguageModel } from "effect/ai";

import { classifyError, type Failure } from "#model/model.ts";
import { emulatedModel, setRules, startEmulator } from "./emulator.ts";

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

it.live("sends the provider no trace ids", () =>
  Effect.gen(function* () {
    const received: Array<IncomingHttpHeaders> = [];
    const provider = createServer((request, response) => {
      received.push(request.headers);
      response.writeHead(400).end();
    });
    yield* Effect.acquireRelease(
      Effect.promise(
        () => new Promise<void>((listening) => provider.listen(0, "127.0.0.1", listening)),
      ),
      () => Effect.sync(() => provider.close()),
    );
    const address = provider.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    yield* LanguageModel.generateText({ prompt: "Hello." }).pipe(
      Effect.ignore,
      Effect.withSpan("step"),
      Effect.provide(emulatedModel(`http://127.0.0.1:${port}`)),
    );

    expect(received).toHaveLength(1);
    expect(Object.keys(received[0] ?? {})).not.toContain("traceparent");
    expect(Object.keys(received[0] ?? {})).not.toContain("b3");
  }).pipe(Effect.scoped),
);
