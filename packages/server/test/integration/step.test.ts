import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";

import { claimConversation, releaseClaim } from "#conversation/claims.ts";
import { readEvents } from "#conversation/events.ts";
import { addInput } from "#conversation/inbox.ts";
import { step } from "#conversation/step.ts";
import { runIteration } from "#conversation/worker.ts";
import { Database } from "#database/database.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";

const NewDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return Database.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const say = (text: string) =>
  addInput({ conversationId: 1, data: { content: [{ type: "text", text }] } });

const iterate = Effect.gen(function* () {
  const claim = Option.getOrThrow(yield* claimConversation());

  yield* runIteration(claim, step);
  yield* releaseClaim(claim);
});

// What the log holds, without what is the same on every reply.
const replies = Effect.map(readEvents(1), (events) =>
  events.flatMap((event): ReadonlyArray<unknown> => {
    switch (event.type) {
      case "model-responded": {
        const { content, stopReason, error } = event.data;
        return [{ content, stopReason, ...(error === undefined ? {} : { error }) }];
      }
      case "turn-finished":
        return [event.data.reason];
      default:
        return [event.type];
    }
  }),
);

it.live("records the reply and its reasoning, and sends both back", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "reply",
        reply: [
          { type: "reasoning", text: "They said hello." },
          { type: "text", text: "Hello." },
        ],
      },
    ]);

    yield* say("Hi.").pipe(Effect.andThen(iterate), Effect.provide(emulatedModel(url)));
    expect(yield* replies).toEqual([
      "input",
      {
        content: [
          {
            type: "thinking",
            thinking: "They said hello.",
            providerData: { openai: { itemId: "rs_2" } },
          },
          { type: "text", text: "Hello.", providerData: { openai: { itemId: "msg_3" } } },
        ],
        stopReason: "stop",
      },
      "done",
    ]);

    yield* say("Again.").pipe(Effect.andThen(iterate), Effect.provide(emulatedModel(url)));
    // The emulator leaves reasoning out of what it records. prompt.test.ts covers sending it back.
    expect((yield* calls(url))[1]).toMatchObject({
      messages: [
        { role: "developer", parts: [{ type: "text", text: expect.stringContaining("Lumkin") }] },
        { role: "user", parts: [{ type: "text", text: "Hi." }] },
        { role: "assistant", parts: [{ type: "text", text: "Hello." }] },
        { role: "user", parts: [{ type: "text", text: "Again." }] },
      ],
    });
  }).pipe(Effect.scoped, Effect.provide(NewDatabase)),
);

it.live("retries a failed call twice, and gives up at once if told to wait too long", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "busy", error: { status: 503, message: "Busy.", headers: { "retry-after-ms": "10" } } },
    ]);
    const model = emulatedModel(url);

    yield* say("Hi.").pipe(Effect.andThen(iterate), Effect.provide(model));
    expect(yield* replies).toMatchObject([
      "input",
      { content: [], stopReason: "error", error: { retryable: true } },
      { content: [], stopReason: "error", error: { retryable: true } },
      { content: [], stopReason: "error", error: { retryable: true } },
      "failed",
    ]);

    // A new input starts the count again.
    yield* setRules(url, [
      {
        id: "limited",
        error: { status: 429, message: "Slow down.", headers: { "retry-after": "120" } },
      },
    ]);
    yield* say("Hi again.").pipe(Effect.andThen(iterate), Effect.provide(model));
    const events = yield* replies;

    expect(events.slice(5)).toMatchObject([
      "input",
      {
        stopReason: "error",
        error: {
          message: expect.stringContaining("asked to wait 2m, which is too long"),
          retryable: true,
        },
      },
      "failed",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewDatabase)),
);
