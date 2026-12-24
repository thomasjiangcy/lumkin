import { isDeepStrictEqual } from "node:util";

import { createEmulator } from "emulate";
import { Effect, Layer, Redacted, Schema } from "effect";

import { OpenAiApi } from "#connections/openai-api.ts";
import { CurrentThread, openAi } from "#model/model.ts";

export const startEmulator = (rules: ReadonlyArray<unknown>, chunkDelayMs = 0) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      createEmulator({
        service: "ai",
        port: 0,
        seed: { ai: { rules, timing: { ttftMs: 0, chunkDelayMs } } },
      }),
    ),
    (emulator) => Effect.promise(() => emulator.close()),
  );

export const setRules = (url: string, rules: ReadonlyArray<unknown>) =>
  Effect.promise(() =>
    fetch(`${url}/_ai/rules`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rules }),
    }),
  );

export const calls = (url: string) =>
  Effect.promise(async () => {
    const body: unknown = await (await fetch(`${url}/_ai/calls`)).json();

    return Array.isArray(body) ? body : [];
  });

export const emulatedModel = (url: string, contextWindow?: number) =>
  openAi({
    model: "gpt-x",
    contextWindow,
    apiKey: Redacted.make("test"),
    apiUrl: `${url}/v1`,
  }).pipe(Layer.provide(Layer.succeed(CurrentThread, "thread")));

export const ConnectedToEmulator = (url: string, contextWindow?: number) =>
  Layer.effectDiscard(
    Effect.flatMap(OpenAiApi, ({ connect }) =>
      connect({
        url: `${url}/v1`,
        key: Redacted.make("test"),
        model: "gpt-x",
        ...(contextWindow === undefined ? {} : { contextWindow }),
      }),
    ),
  );

export const EmulatedModel = (rules: ReadonlyArray<unknown>) =>
  Effect.map(startEmulator(rules), ({ url }) => emulatedModel(url)).pipe(Layer.unwrap);

const Request = Schema.Struct({
  tools: Schema.Array(Schema.Json),
  messages: Schema.Array(Schema.Json),
});

export const rewrites = (url: string) =>
  calls(url).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Request))),
    Effect.map((requests) =>
      requests.flatMap(({ tools, messages }, index) => {
        const next = requests[index + 1];

        return next === undefined ||
          isDeepStrictEqual(
            { tools, messages },
            { tools: next.tools, messages: next.messages.slice(0, messages.length) },
          )
          ? []
          : [index + 1];
      }),
    ),
  );
