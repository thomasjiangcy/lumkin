import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Database } from "#database/database.ts";
import * as LocalFiles from "#files/local.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { render, type Sections } from "#prompt/sections.ts";
import { Instructions, step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import { readThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { runIteration } from "#thread/worker.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { type RegisteredTool, ToolRegistry } from "#tools/registry.ts";
import { makeTool } from "#tools/tool.ts";
import { toListeners } from "#updates.ts";
import { addInput } from "./queueing.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, rewrites, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, main, NewWorkspace, owner } from "./new-database.ts";

const NewData = Layer.mergeAll(
  inNewDataDirectory(Layer.mergeAll(Database, LocalOutputs.layer, LocalFiles.layer)),
  toListeners,
  inProcess,
  Summaries.layerMemory,
  LoadedFiles.layerMemory,
  WithoutModel,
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
      (asked.at(-1)?.messages ?? []).map(({ role, parts }) =>
        role === "developer" ? parts.map(({ text }) => text).join("") : role,
      ),
    ),
  );

const hello = [{ id: "reply", reply: [{ type: "text", text: "Hello." }] }];

const identity = { name: "Identity", text: "Be brief." };
const brief = render([identity]);

const turnWith = (
  url: string,
  tools: ReadonlyArray<RegisteredTool>,
  instructions: Sections = [identity],
) =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Hi." }] },
    });
    const claim = Option.getOrThrow(yield* claimThread());

    yield* runIteration(claim, step);
    yield* releaseClaim(claim);

    return yield* sentTo(url);
  }).pipe(
    Effect.provideService(ToolRegistry, tools),
    Effect.provideService(Instructions, instructions),
    Effect.provide(emulatedModel(url)),
  );

it.live("tells the model where in the thread its tools changed, and keeps it there", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    expect(yield* turnWith(url, [readFile, search])).toEqual([brief, "user"]);
    expect(yield* turnWith(url, today)).toEqual([brief, "user", "assistant", "user", allChanged]);
    expect(yield* turnWith(url, today)).toEqual([
      brief,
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
    expect(yield* turnWith(url, [reworded])).toEqual([brief, "user", "assistant", "user"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

const summariseUpTo = (upTo: number) =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Go on." }] },
    });
    const claim = Option.getOrThrow(yield* claimThread());

    yield* appendEvent(claim, {
      type: "compacted",
      data: {
        upTo,
        summary: "They said hi.",
        provider: "test",
        model: "test",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      },
    });
    yield* releaseClaim(claim);
  });

const lastSeq = Effect.map(readEvents(main), (events) => events.at(-1)?.seq ?? 0);

it.live("drops the note once every reply made with the old tools is summarised", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile, search]);
    const upTo = yield* lastSeq;
    yield* turnWith(url, today);
    yield* summariseUpTo(upTo);

    expect(yield* turnWith(url, today)).toEqual([brief, "user", "assistant", "user"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

const scripts = (items: Readonly<Record<string, string>>) => ({
  name: "Tools for scripts",
  text: "Call these in a script.",
  items,
});
const withGmail = [
  identity,
  scripts({ gmail: "- gmail works as ana.", "gmail.search": "- gmail.search" }),
];
const withBoth = [
  identity,
  scripts({ gmail: "- gmail works as ana or bo.", "gmail.search": "- gmail.search" }),
];

const instructionsNote = (...lines: ReadonlyArray<string>) =>
  [
    "Your instructions have changed since your last reply.",
    "<instructions-changed>",
    ...lines,
    "</instructions-changed>",
  ].join("\n");

const gmailAdded = instructionsNote(
  "# Tools for scripts",
  "Call these in a script.",
  "- gmail works as ana.",
  "- gmail.search",
);
const accountAdded = instructionsNote(
  "# Tools for scripts",
  "Changed:",
  "- gmail works as ana or bo.",
);

it.live("keeps the instructions a thread started with, and notes what changed since", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile]);
    expect(yield* turnWith(url, [readFile], withGmail)).toEqual([
      brief,
      "user",
      "assistant",
      "user",
      gmailAdded,
    ]);
    expect(yield* turnWith(url, [readFile], withBoth)).toEqual([
      brief,
      "user",
      "assistant",
      "user",
      gmailAdded,
      "assistant",
      "user",
      accountAdded,
    ]);
    expect((yield* turnWith(url, [readFile], [identity])).at(-1)).toBe(
      instructionsNote("No longer applies: Tools for scripts"),
    );
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("notes changed tools and instructions together", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile, search]);
    expect((yield* turnWith(url, today, withGmail)).at(-1)).toBe(`${allChanged}\n\n${gmailAdded}`);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("starts again from the latest instructions once the thread is summarised", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile]);
    const upTo = yield* lastSeq;
    yield* turnWith(url, [readFile], withGmail);
    yield* summariseUpTo(upTo);

    expect(yield* turnWith(url, [readFile], withGmail)).toEqual([
      render(withGmail),
      "user",
      "assistant",
      "user",
    ]);
    expect((yield* turnWith(url, [readFile], withBoth)).slice(-2)).toEqual(["user", accountAdded]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live("only ever adds to what it sent, until the thread is summarised", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);
    const everyKindOfChange = [
      [identity],
      withGmail,
      withBoth,
      withBoth.toReversed(),
      [{ ...identity, text: "Be kind." }],
      withGmail,
    ];

    yield* Effect.forEach(everyKindOfChange, (sections) => turnWith(url, [readFile], sections));
    expect(yield* rewrites(url)).toEqual([]);

    const upTo = yield* lastSeq;
    yield* turnWith(url, [readFile], withGmail);
    yield* summariseUpTo(upTo);
    yield* turnWith(url, [readFile], withGmail);
    yield* turnWith(url, [readFile], withBoth);
    expect(yield* rewrites(url)).toEqual([everyKindOfChange.length + 1]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

const clocksIn = (url: string) =>
  calls(url).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Asked)),
    Effect.map((asked) =>
      (asked.at(-1)?.messages ?? []).flatMap(({ role, parts }) =>
        role === "user"
          ? parts.map(({ text = "" }) => / at="[^"]*:\d\d(Z|[+-][\d:]+)"/.exec(text)?.[1])
          : [],
      ),
    ),
  );

const moveTo = Effect.fnUntraced(function* (timeZone: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into settings (key, value, changed_at)
    values ('locale.time_zone', ${JSON.stringify(timeZone)}, 0)
    on conflict (key) do update set value = excluded.value
  `;
});

it.live("leaves the times already sent alone when the time zone changes, without a note", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile]);
    yield* moveTo("Asia/Tokyo");
    yield* turnWith(url, [readFile]);
    yield* moveTo("Asia/Singapore");
    yield* turnWith(url, [readFile]);

    expect(yield* turnWith(url, [readFile])).toEqual([
      brief,
      ...Array.from({ length: 3 }, () => ["user", "assistant"]).flat(),
      "user",
    ]);
    expect(yield* clocksIn(url)).toEqual(["Z", "+09:00", "+08:00", "+08:00"]);
    expect(yield* rewrites(url)).toEqual([]);

    yield* summariseUpTo(1);
    yield* turnWith(url, [readFile]);
    expect(yield* clocksIn(url)).toEqual([
      undefined,
      "+09:00",
      ...Array.from({ length: 4 }, () => "+08:00"),
    ]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

const withoutInstructions = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* Effect.forEach(
    yield* sql<{ name: string }>`
      select name from sqlite_schema where type = 'trigger' and tbl_name = 'events'
    `,
    ({ name }) => sql.unsafe(`drop trigger ${name}`),
  );
  yield* sql`delete from events where type = 'instructions'`;
});

it.live("tells a thread from before instructions were kept which tools changed, once", () =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(hello);

    yield* turnWith(url, [readFile, search]);
    yield* withoutInstructions;

    expect(yield* turnWith(url, today, withGmail)).toEqual([
      render(withGmail),
      "user",
      "assistant",
      "user",
      allChanged,
    ]);
    expect((yield* turnWith(url, today, withGmail)).slice(-2)).toEqual(["assistant", "user"]);
  }).pipe(Effect.scoped, Effect.provide(NewData)),
);

it.live(
  "adds instructions to a thread only when they change, and never shows them on the page",
  () =>
    Effect.gen(function* () {
      const { url } = yield* startEmulator(hello);
      const kept = Effect.map(readEvents(main), (events) =>
        events.filter(({ type }) => type === "instructions"),
      );

      yield* turnWith(url, [readFile]);
      yield* turnWith(url, [readFile]);
      expect(yield* kept).toHaveLength(1);
      yield* turnWith(url, [readFile], withGmail);
      expect(yield* kept).toHaveLength(2);

      const { events, earlier } = yield* readThread(main);
      expect(events.map(({ type }) => type)).toEqual(
        Array.from({ length: 3 }, () => ["input", "model-responded", "turn-finished"]).flat(),
      );
      expect(earlier).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NewData)),
);
