import { createEmulator } from "emulate";
import { Effect, Layer, Redacted } from "effect";

import { OpenAiApi } from "#connections/openai-api.ts";
import { openAi } from "#model/model.ts";

/**
 * Vercel's emulator of model APIs, answering by the rules given instead of a model. `chunkDelayMs`
 * slows each streamed piece of a reply.
 */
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

/** Requests the emulator received, oldest first. */
export const calls = (url: string) =>
  Effect.promise(async () => {
    const body: unknown = await (await fetch(`${url}/_ai/calls`)).json();

    return Array.isArray(body) ? body : [];
  });

/** `contextWindow` is how many tokens a prompt can have, unknown if left out. */
export const emulatedModel = (url: string, contextWindow?: number) =>
  openAi({ model: "gpt-x", contextWindow, apiKey: Redacted.make("test"), apiUrl: `${url}/v1` });

/**
 * Connects Lumkin's model to the emulator, the way the owner connects one. `contextWindow` is how
 * many tokens a prompt can have, unknown if left out.
 */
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
