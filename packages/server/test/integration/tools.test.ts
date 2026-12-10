import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Layer, Option, Schedule, Stream } from "effect";
import type { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { Environment, readAll, writeAll } from "#environment/environment.ts";
import * as LocalEnvironment from "#environment/local.ts";
import { McpServers } from "#mcp/servers.ts";
import { Search } from "#search/search.ts";
import { inProcess, type Wakeup } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { OutputStore } from "#tools/outputs/outputs.ts";
import { editFile } from "#tools/edit-file.ts";
import { grepOutput } from "#tools/grep-output.ts";
import { readFile } from "#tools/read-file.ts";
import { readOutput } from "#tools/read-output.ts";
import { toolsFor } from "#tools/registry.ts";
import { shell } from "#tools/shell.ts";
import { writeFile } from "#tools/write-file.ts";
import { toListeners, type Updates } from "#updates.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return Layer.merge(
    LocalEnvironment.layerAt(yield* fs.makeTempDirectoryScoped()),
    LocalOutputs.layerAt(yield* fs.makeTempDirectoryScoped()),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const context = { threadId: 1, callId: "call_0" };

const shown = <E, R>(result: Effect.Effect<ReadonlyArray<{ readonly type: string }>, E, R>) =>
  Effect.map(result, (content) =>
    content
      .map((part) => ("text" in part && typeof part.text === "string" ? part.text : ""))
      .join(""),
  );

const failure = <A, R>(result: Effect.Effect<A, { readonly message: string }, R>) =>
  Effect.map(Effect.flip(result), ({ message }) => message);

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}\n`).join("");

it.live("writes a file, creating its folders, and reads it a page at a time", () =>
  Effect.gen(function* () {
    expect(
      yield* shown(
        writeFile.run({ path: "notes/plan.txt", content: "one\ntwo\nthree\n" }, context),
      ),
    ).toBe("Wrote 14 bytes to notes/plan.txt.");

    expect(yield* shown(readFile.run({ path: "notes/plan.txt" }, context))).toBe("one\ntwo\nthree");
    expect(
      yield* shown(readFile.run({ path: "notes/plan.txt", offset: 2, limit: 1 }, context)),
    ).toBe("two\n[Lines 2–2 shown. More from offset 3.]");
    expect(yield* shown(readFile.run({ path: "notes/plan.txt", offset: 9 }, context))).toBe(
      "[Nothing from line 9: there are fewer lines.]",
    );
  }).pipe(Effect.provide(Local)),
);

it.live("stops a page at about 40 KB, and shows the start of a line too long for one", () =>
  Effect.gen(function* () {
    yield* writeFile.run(
      { path: "wide.txt", content: `${"x".repeat(30_000)}\n`.repeat(3) },
      context,
    );
    yield* writeFile.run({ path: "long.txt", content: "y".repeat(100_000) }, context);

    expect(yield* shown(readFile.run({ path: "wide.txt" }, context))).toBe(
      `${"x".repeat(30_000)}\n[Lines 1–1 shown. More from offset 2.]`,
    );
    expect(yield* shown(readFile.run({ path: "long.txt" }, context))).toBe(
      `${"y".repeat(40_000)}…`,
    );
  }).pipe(Effect.provide(Local)),
);

it.live("fails to read a missing file or one that isn't text", () =>
  Effect.gen(function* () {
    yield* writeFile.run({ path: "image.bin", content: "\u0000\u0001" }, context);

    expect(yield* failure(readFile.run({ path: "missing.txt" }, context))).toBe(
      "missing.txt doesn't exist.",
    );
    expect(yield* failure(readFile.run({ path: "image.bin" }, context))).toBe(
      "image.bin isn't a text file.",
    );
  }).pipe(Effect.provide(Local)),
);

it.live("runs a command, and fails with its output when it fails", () =>
  Effect.gen(function* () {
    expect(yield* shown(shell.run({ command: "echo hello" }, context))).toBe(
      "hello\n[Exit code 0.]",
    );
    expect(yield* failure(shell.run({ command: "echo out; echo oops >&2; exit 3" }, context))).toBe(
      "out\n[stderr]\noops\n[Exit code 3.]",
    );
  }).pipe(Effect.provide(Local)),
);

it.live("stops a command at the timeout it was given, and says so", () =>
  Effect.gen(function* () {
    const running = yield* Effect.forkChild(
      failure(
        shell.run({ command: "echo started; : > started; exec sleep 30", timeout: 5 }, context),
      ),
    );

    // Once the command has written the file, it has started, and so has its timer. It starts no
    // process after that, which a stop could miss and leave to be killed 2 s later.
    yield* TestClock.withLive(
      readAll("started", { maxBytes: 100 }).pipe(
        Effect.retry(Schedule.spaced(Duration.millis(10))),
      ),
    );
    yield* TestClock.adjust(Duration.seconds(5));

    expect(yield* Fiber.join(running)).toBe("started\n[Stopped at its timeout of 5s.]");
  }).pipe(Effect.provide([Local, TestClock.layer()])),
);

it.live("reads and searches a kept output", () =>
  Effect.gen(function* () {
    const store = yield* OutputStore;
    const kept = { call_id: "call_1" };

    yield* store.write({ threadId: 1, callId: "call_1" }, Stream.make(encode(numbered(300))));

    expect(yield* shown(readOutput.run({ ...kept, offset: 299 }, context))).toBe(
      "line 299\nline 300",
    );
    expect(yield* shown(grepOutput.run({ ...kept, pattern: "^line 1\\d$" }, context))).toBe(
      Array.from({ length: 10 }, (_, index) => `${index + 10}: line ${index + 10}`).join("\n"),
    );
    expect(yield* shown(grepOutput.run({ ...kept, pattern: "line" }, context))).toContain(
      "100: line 100\n[The first 100 matches. Narrow the pattern for others.]",
    );
    expect(yield* shown(grepOutput.run({ ...kept, pattern: "^nothing" }, context))).toBe(
      "No lines match.",
    );
    expect(yield* failure(grepOutput.run({ ...kept, pattern: "(" }, context))).toContain(
      "The pattern isn't a valid regular expression",
    );
  }).pipe(Effect.provide(Local)),
);

it.live("reads only the thread's own outputs", () =>
  Effect.gen(function* () {
    const store = yield* OutputStore;

    yield* store.write({ threadId: 2, callId: "call_1" }, Stream.make(encode("secret\n")));

    expect(yield* failure(readOutput.run({ call_id: "call_1" }, context))).toBe(
      'No output is kept for call_id "call_1".',
    );
    expect(yield* failure(grepOutput.run({ call_id: "call_1", pattern: "." }, context))).toBe(
      'No output is kept for call_id "call_1".',
    );
  }).pipe(Effect.provide(Local)),
);

const contentsOf = (path: string) =>
  Effect.map(readAll(path, { maxBytes: 1_000_000 }), (bytes) =>
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
  );

const edited = (
  path: string,
  content: string,
  edits: ReadonlyArray<{ oldText: string; newText: string }>,
) =>
  Effect.gen(function* () {
    yield* writeAll(path, encode(content));
    const said = yield* shown(editFile.run({ path, edits }, context));
    return { said, content: yield* contentsOf(path) };
  });

it.live("replaces exact text, several places at once, each found in the file as it was", () =>
  Effect.gen(function* () {
    expect(
      yield* edited("plan.ts", "const a = 1;\nconst b = 2;\nconst c = 3;\n", [
        { oldText: "const a = 1;", newText: "const a = 10;" },
        { oldText: "const c = 3;\n", newText: "const c = 30;\nconst d = 40;\n" },
      ]),
    ).toEqual({
      said: "Replaced 2 blocks in plan.ts.",
      content: "const a = 10;\nconst b = 2;\nconst c = 30;\nconst d = 40;\n",
    });
    expect((yield* edited("one.txt", "one\ntwo\n", [{ oldText: "two", newText: "2" }])).said).toBe(
      "Replaced 1 block in one.txt.",
    );
  }).pipe(Effect.provide(Local)),
);

it.live("says why it changed nothing, and leaves the file as it was", () =>
  Effect.gen(function* () {
    const original = "same\nsame\nother\n";
    const refused = (edits: ReadonlyArray<{ oldText: string; newText: string }>) =>
      Effect.gen(function* () {
        yield* writeAll("notes.txt", encode(original));
        const message = yield* failure(editFile.run({ path: "notes.txt", edits }, context));
        expect(yield* contentsOf("notes.txt")).toBe(original);
        return message;
      });

    expect(yield* refused([{ oldText: "missing", newText: "x" }])).toBe(
      "Could not find the exact text in notes.txt. The old text must match exactly including all whitespace and newlines.",
    );
    expect(
      yield* refused([
        { oldText: "other", newText: "x" },
        { oldText: "missing", newText: "x" },
      ]),
    ).toBe(
      "Could not find edits[1] in notes.txt. The oldText must match exactly including all whitespace and newlines.",
    );
    expect(yield* refused([{ oldText: "same", newText: "x" }])).toBe(
      "Found 2 occurrences of the text in notes.txt. The text must be unique. Please provide more context to make it unique.",
    );
    expect(
      yield* refused([
        { oldText: "same\nother", newText: "x" },
        { oldText: "other\n", newText: "y" },
      ]),
    ).toBe(
      "edits[0] and edits[1] overlap in notes.txt. Merge them into one edit or target disjoint regions.",
    );
    expect(yield* refused([{ oldText: "", newText: "x" }])).toBe(
      "oldText must not be empty in notes.txt.",
    );
    expect(yield* refused([{ oldText: "other", newText: "other" }])).toBe(
      "No changes made to notes.txt. The replacement produced identical content. This might indicate an issue with special characters or the text not existing as expected.",
    );
    expect(
      yield* failure(
        editFile.run({ path: "gone.txt", edits: [{ oldText: "a", newText: "b" }] }, context),
      ),
    ).toBe("gone.txt doesn't exist.");
    yield* writeAll("image.bin", new Uint8Array([0, 1, 255]));
    expect(
      yield* failure(
        editFile.run({ path: "image.bin", edits: [{ oldText: "a", newText: "b" }] }, context),
      ),
    ).toBe("image.bin isn't a text file.");
  }).pipe(Effect.provide(Local)),
);

it.live("keeps the file's own line endings and byte order mark", () =>
  Effect.gen(function* () {
    expect(
      (yield* edited("windows.txt", "\uFEFFone\r\ntwo\r\nthree\r\n", [
        { oldText: "two\n", newText: "2\n2.5\n" },
      ])).content,
    ).toBe("\uFEFFone\r\n2\r\n2.5\r\nthree\r\n");
    // Only the lines it touches change, so a file mixing endings keeps the others.
    expect(
      (yield* edited("mixed.txt", "one\r\ntwo\nthree\r\n", [{ oldText: "three", newText: "3" }]))
        .content,
    ).toBe("one\r\ntwo\n3\r\n");
  }).pipe(Effect.provide(Local)),
);

it.live("finds text that differs only in trailing spaces or typographic quotes and dashes", () =>
  Effect.gen(function* () {
    const result = yield* edited(
      "story.md",
      "# Title  \nShe said \u201Chello\u201D \u2014 twice.   \nKept   \n",
      [{ oldText: 'She said "hello" - twice.', newText: 'She said "goodbye".' }],
    );

    // The line it touched is rewritten. The others keep their bytes, trailing spaces included.
    expect(result).toEqual({
      said: "Replaced 1 block in story.md.",
      content: '# Title  \nShe said "goodbye".\nKept   \n',
    });
  }).pipe(Effect.provide(Local)),
);

it.live("offers the tools that act in an environment only when there is one", () =>
  Effect.gen(function* () {
    const search = yield* Search;
    const mcp = yield* McpServers;
    const threads = yield* Effect.context<SqlClient.SqlClient | Wakeup | Updates>();
    expect(toolsFor(search, mcp, Option.none(), threads).map(({ name }) => name)).toEqual([
      "current_time",
      "read_output",
      "grep_output",
      "web_fetch",
      "web_search",
      "codemode",
      "connect",
      "reply_in_thread",
      "change_setting",
    ]);

    const tools = toolsFor(search, mcp, Option.some(yield* Environment), threads);
    const run = tools.find(({ name }) => name === "shell");

    expect(tools.map(({ name }) => name)).toEqual([
      "current_time",
      "read_output",
      "grep_output",
      "web_fetch",
      "web_search",
      "codemode",
      "connect",
      "reply_in_thread",
      "change_setting",
      "read_file",
      "write_file",
      "edit_file",
      "shell",
    ]);
    // Each brings the environment it was given, so running it needs none.
    expect(yield* shown(run?.run({ command: "echo here" }, context) ?? Effect.succeed([]))).toBe(
      "here\n[Exit code 0.]",
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(Local, inNewDataDirectory(ServerDatabase), inProcess, toListeners),
    ),
  ),
);
