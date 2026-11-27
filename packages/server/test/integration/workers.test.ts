import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, FileSystem, Layer, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { inProcess } from "#conversation/wakeup.ts";
import { Database } from "#database/database.ts";
import { Files } from "#files/local.ts";
import { type Environments, localIn, none } from "#environment/environments.ts";
import { Server } from "#server.ts";
import { Outputs } from "#tools/outputs/local.ts";
import { Workers } from "#workers.ts";
import { calls, emulatedModel, startEmulator } from "./emulator.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory } from "./new-database.ts";

const Lumkin = (url: string, environments: Layer.Layer<Environments, unknown>) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Layer.merge(Server, Workers).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide([emulatedModel(url), environments, inProcess]),
        Layer.provideMerge(inNewDataDirectory(Layer.mergeAll(Database, Outputs, Files))),
      ),
    ),
  );

const Events = Schema.Struct({
  events: Schema.Array(Schema.Struct({ type: Schema.String, data: Schema.Unknown })),
});

const start = (text: string) =>
  HttpClientRequest.post("/conversations").pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text }] }),
    HttpClient.execute,
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ conversationId: Schema.Int }))),
  );

/** The conversation's events, once its turn has finished. */
const finishedTurn = (conversationId: number) =>
  HttpClient.get(`/conversations/${conversationId}/events`).pipe(
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Events)),
    Effect.filterOrFail(({ events }) => events.at(-1)?.type === "turn-finished"),
    Effect.retry(Schedule.spaced(Duration.millis(50))),
    Effect.timeout(Duration.seconds(10)),
    Effect.map(({ events }) => events),
  );

const answer = {
  id: "answer",
  match: { hasToolResult: true },
  reply: [{ type: "text", text: "Done." }],
};

it.live("answers a message sent through the API", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      { id: "reply", reply: [{ type: "text", text: "Hello." }] },
    ]);

    yield* Effect.gen(function* () {
      const { conversationId } = yield* start("Hi.");
      const events = yield* finishedTurn(conversationId);

      expect(events.map(({ type }) => type)).toEqual(["input", "model-responded", "turn-finished"]);
      expect(events[1]?.data).toMatchObject({ content: [{ type: "text", text: "Hello." }] });
    }).pipe(Effect.provide(Lumkin(url, none)));

    // Without an environment, no tool acts on files or runs commands.
    expect((yield* calls(url))[0]).toMatchObject({
      tools: ["current_time", "read_output", "grep_output"],
    });
  }).pipe(Effect.scoped),
);

it.live("runs commands in the environment, when there is one", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const { url } = yield* startEmulator([
      {
        id: "ask",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "shell",
            arguments: { command: "echo hi > note.txt; cat note.txt" },
          },
        ],
      },
      answer,
    ]);

    yield* Effect.gen(function* () {
      const { conversationId } = yield* start("Write a note.");
      const events = yield* finishedTurn(conversationId);

      expect(events.find(({ type }) => type === "tool-finished")?.data).toEqual({
        toolCallId: expect.any(String),
        content: [{ type: "text", text: "hi\n[Exit code 0.]" }],
        isError: false,
      });
    }).pipe(Effect.provide(Lumkin(url, localIn(directory))));

    expect(yield* fs.readFileString(`${directory}/note.txt`)).toBe("hi\n");
    expect((yield* calls(url))[0]).toMatchObject({
      tools: ["current_time", "read_output", "grep_output", "read_file", "write_file", "shell"],
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
