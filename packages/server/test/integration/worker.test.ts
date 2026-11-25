import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";

import { type Claim, claimConversation } from "../../src/conversation/claims.ts";
import { appendEvent, readEvents, turnFinished } from "../../src/conversation/events.ts";
import { addInput } from "../../src/conversation/inbox.ts";
import { runIteration } from "../../src/conversation/worker.ts";
import { Database } from "../../src/database/database.ts";

const NewDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return Database.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const claim = Effect.map(claimConversation(), Option.getOrThrow);

const types = Effect.map(readEvents(1), (events) => events.map(({ type }) => type));

const reply = Effect.fnUntraced(function* (claim: Claim) {
  yield* appendEvent(claim, { type: "reply", data: null });

  return "done" as const;
});

it.live("takes the input, runs a step and finishes the turn", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: null });
    yield* runIteration(yield* claim, reply);

    expect(yield* types).toEqual(["input", "reply", turnFinished]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("adds an input that arrives during a step to the same turn", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: null });
    const claimed = yield* claim;

    yield* runIteration(claimed, (claim) =>
      Effect.andThen(addInput({ conversationId: 1, data: null }), reply(claim)),
    );
    expect(yield* types).toEqual(["input", "reply"]);

    yield* runIteration(claimed, reply);
    expect(yield* types).toEqual(["input", "reply", "input", "reply", turnFinished]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("leaves the turn unfinished while there is more to do, or when a step fails", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: null });
    const claimed = yield* claim;

    yield* runIteration(claimed, () => Effect.succeed("continue"));
    expect(yield* types).toEqual(["input"]);

    const error = yield* Effect.flip(runIteration(claimed, () => Effect.fail("stopped")));
    expect(error).toBe("stopped");
    expect(yield* types).toEqual(["input"]);
  }).pipe(Effect.provide(NewDatabase)),
);
