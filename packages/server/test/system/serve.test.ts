import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, FileSystem, Schedule, Schema } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { run, serve } from "./lumkin.ts";

const Events = Schema.Struct({ events: Schema.Array(Schema.Struct({ type: Schema.String })) });

const request = (url: string, init?: RequestInit) =>
  Effect.promise(async () => {
    const response = await fetch(url, init);

    const body: unknown = await response.json();

    return { status: response.status, body };
  });

it.live("answers a message, runs a tool in its workspace, and exits with 0 when stopped", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "shell", arguments: { command: "echo hi > note.txt" } }],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ]);
    const lumkin = yield* serve({
      LUMKIN_DATA_DIR: directory,
      LUMKIN_ENVIRONMENT: "local",
      LUMKIN_MODEL: "openai/gpt-x",
      OPENAI_BASE_URL: `${emulator.url}/v1`,
    });

    expect(yield* request(`${lumkin.url}/health`)).toEqual({ status: 200, body: { status: "ok" } });

    const started = yield* request(`${lumkin.url}/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: [{ type: "text", text: "Write a note." }] }),
    });
    const { conversationId } = yield* Schema.decodeUnknownEffect(
      Schema.Struct({ conversationId: Schema.Int }),
    )(started.body);
    const { events } = yield* request(`${lumkin.url}/conversations/${conversationId}/events`).pipe(
      Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(Events)(body)),
      Effect.filterOrFail(({ events }) => events.at(-1)?.type === "turn-finished"),
      Effect.retry(Schedule.spaced(Duration.millis(100))),
      Effect.timeout(Duration.seconds(20)),
    );

    expect(events.map(({ type }) => type)).toEqual([
      "input",
      "model-responded",
      "tool-started",
      "tool-finished",
      "model-responded",
      "turn-finished",
    ]);
    expect(yield* fs.readFileString(`${directory}/workspace/note.txt`)).toBe("hi\n");
    expect((yield* lumkin.stop).code).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("exits with 1 when it can't start", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const settings = { LUMKIN_DATA_DIR: directory, LUMKIN_MODEL: "openai/gpt-x" };

    expect((yield* run(["serve"], { ...settings, LUMKIN_PORT: "none" })).code).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
