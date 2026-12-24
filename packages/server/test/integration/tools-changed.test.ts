import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";

import { Database } from "#database/database.ts";
import * as LocalFiles from "#files/local.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { addInput } from "#thread/queue.ts";
import { step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import { runIteration } from "#thread/worker.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { type RegisteredTool, ToolRegistry } from "#tools/registry.ts";
import { makeTool } from "#tools/tool.ts";
import { toListeners } from "#updates.ts";
import { calls, emulatedModel, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, main, NewWorkspace, owner } from "./new-database.ts";

const NewData = Layer.mergeAll(
  inNewDataDirectory(Layer.mergeAll(Database, LocalOutputs.layer, LocalFiles.layer)),
  toListeners,
  Summaries.layerMemory,
  LoadedFiles.layerMemory,
  NewWorkspace,
);

const tool = (
  name: string,
  fields: Readonly<Record<string, Schema.Codec<unknown, unknown>>>,
  description = "Does it.",
) =>
  makeTool({
    name,
    description,
    parameters: Schema.Struct(fields),
    replay: "unsafe",
    run: () => Effect.succeed([{ type: "text", text: "Done." }] as const),
  });

const path = { path: Schema.String };
const readFile = tool("read_file", path);
const search = tool("search", { for: Schema.String });
const today = [
  tool("workspace__read", path),
  tool("search", { for: Schema.String, limit: Schema.Int }),
];

const note = (...lines: ReadonlyArray<string>) =>
  [
    "Your tools have changed since your last reply.",
    "<tools-changed>",
    ...lines,
    "</tools-changed>",
  ].join("\n");

const allChanged = note(
  "No longer available: read_file",
  "New: workspace__read",
  "Inputs changed: search",
);

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({
        role: Schema.String,
        parts: Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) })),
      }),
    ),
  }),
);

const sentTo = (url: string) =>
  calls(url).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Asked)),
    Effect.map((asked) =>
      (asked.at(-1)?.messages ?? [])
        .slice(1)
        .map(({ role, parts }) =>
          role === "developer" ? parts.map(({ text }) => text).join("") : role,
        ),
    ),
  );

const hello = [{ id: "reply", reply: [{ type: "text", text: "Hello." }] }];

const turnWith = (url: string, tools: ReadonlyArray<RegisteredTool>) =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Hi." }] },
    });
    const claim = Option.getOrThrow(yield* claimThread());

    yield* runIteration(claim, step);
    yield* releaseClaim(claim);

    return yield* sentTo(url);
  }).pipe(Effect.provideService(ToolRegistry, tools), Effect.provide(emulatedModel(url)));

it.live("tells the model where in the thread its tools changed, and keeps it there", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    expect(yield* turnWith(url, [readFile, search])).toEqual(["user"]);
    expect(yield* turnWith(url, today)).toEqual(["user", "assistant", "user", allChanged]);
    expect(yield* turnWith(url, today)).toEqual([
      "user",
      "assistant",
      "user",
      allChanged,
      "assistant",
      "user",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("says nothing when only a tool's wording changed", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);
    const reworded = tool(
      "read_file",
      { path: Schema.String.annotate({ description: "Where it is." }) },
      "Reads a file.",
    );

    yield* turnWith(url, [readFile]);
    expect(yield* turnWith(url, [reworded])).toEqual(["user", "assistant", "user"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("drops the note once every reply made with the old tools is summarised", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile, search]);
    const before = yield* readEvents(main);
    yield* turnWith(url, today);

    const claim = Option.getOrThrow(
      yield* addInput({
        threadId: main,
        data: { authorId: owner, content: [{ type: "text", text: "Go on." }] },
      }).pipe(Effect.andThen(claimThread())),
    );
    yield* appendEvent(claim, {
      type: "compacted",
      data: {
        upTo: before.at(-1)?.seq ?? 0,
        summary: "They said hi.",
        provider: "test",
        model: "test",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      },
    });
    yield* releaseClaim(claim);

    expect(yield* turnWith(url, today)).toEqual(["user", "assistant", "user"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);
