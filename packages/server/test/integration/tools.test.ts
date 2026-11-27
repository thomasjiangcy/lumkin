import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Layer, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Environment, readAll } from "#environment/environment.ts";
import { layer as localEnvironment } from "#environment/local.ts";
import { layer as localOutputs } from "#tools/outputs/local.ts";
import { OutputStore } from "#tools/outputs/outputs.ts";
import { grepOutput } from "#tools/grep-output.ts";
import { readFile } from "#tools/read-file.ts";
import { readOutput } from "#tools/read-output.ts";
import { ToolRegistry, toolsIn } from "#tools/registry.ts";
import { shell } from "#tools/shell.ts";
import { writeFile } from "#tools/write-file.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return Layer.merge(
    localEnvironment(yield* fs.makeTempDirectoryScoped()),
    localOutputs(yield* fs.makeTempDirectoryScoped()),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const context = { conversationId: 1, callId: "call_0" };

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

    yield* store.write({ conversationId: 1, callId: "call_1" }, Stream.make(encode(numbered(300))));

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

it.live("reads only the conversation's own outputs", () =>
  Effect.gen(function* () {
    const store = yield* OutputStore;

    yield* store.write({ conversationId: 2, callId: "call_1" }, Stream.make(encode("secret\n")));

    expect(yield* failure(readOutput.run({ call_id: "call_1" }, context))).toBe(
      'No output is kept for call_id "call_1".',
    );
    expect(yield* failure(grepOutput.run({ call_id: "call_1", pattern: "." }, context))).toBe(
      'No output is kept for call_id "call_1".',
    );
  }).pipe(Effect.provide(Local)),
);

const registered = Effect.service(ToolRegistry);

it.live("offers the tools that act in an environment only when there is one", () =>
  Effect.gen(function* () {
    expect((yield* registered).map(({ name }) => name)).toEqual([
      "current_time",
      "read_output",
      "grep_output",
    ]);

    const tools = toolsIn(yield* Environment);
    const run = tools.find(({ name }) => name === "shell");

    expect(tools.map(({ name }) => name)).toEqual([
      "current_time",
      "read_output",
      "grep_output",
      "read_file",
      "write_file",
      "shell",
    ]);
    // Each brings the environment it was given, so running it needs none.
    expect(yield* shown(run?.run({ command: "echo here" }, context) ?? Effect.succeed([]))).toBe(
      "here\n[Exit code 0.]",
    );
  }).pipe(Effect.provide(Local)),
);
