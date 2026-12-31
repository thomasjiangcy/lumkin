import type { Channels } from "#external/channel.ts";
import type { DocumentServices } from "#documents/services.ts";
import type { EmailServices } from "#email/services.ts";
import type { Embedding } from "#embedding/embedding.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Layer, Schedule, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { BrowserPages } from "#browser/pages.ts";
import type { Backups } from "#backups/backups.ts";
import type { ApplePush } from "#connections/apple-push.ts";
import type { Credentials } from "#credentials/credentials.ts";
import { Connectors } from "#connections/connectors.ts";
import { Database } from "#database/database.ts";
import { Environment, readAll, writeAll } from "#environment/environment.ts";
import * as LocalEnvironment from "#environment/local.ts";
import * as LocalFiles from "#files/local.ts";
import { FileSources } from "#files/sources.ts";
import { FileStore } from "#files/store.ts";
import { Online } from "#machines/online.ts";
import { McpServers } from "#mcp/servers.ts";
import type { Models } from "#model/models.ts";
import type { ModelConnections } from "#model/providers.ts";
import { Search } from "#search/search.ts";
import { startThread } from "#thread/threads.ts";
import { inProcess, type Wakeup } from "#thread/wakeup.ts";
import { editFile } from "#tools/edit-file.ts";
import { fetchFiles } from "#tools/fetch-files.ts";
import { grepOutput } from "#tools/grep-output.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { OutputStore } from "#tools/outputs/outputs.ts";
import { readFile } from "#tools/read-file.ts";
import { readOutput } from "#tools/read-output.ts";
import { type NookServices, toolsFor, toolsForLook, toolsForPrivateLook } from "#tools/registry.ts";
import { shell } from "#tools/shell.ts";
import type { ToolResult } from "#tools/tool.ts";
import { writeFile } from "#tools/write-file.ts";
import { toListeners } from "#updates.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { SnapshotPackages } from "#snapshots/packages.ts";
import { inNewDataDirectory, main, owner, ServerDatabase, side } from "./new-database.ts";
import { ownersToolsWithout } from "./owners-tools.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const Workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return Layer.merge(
    LocalEnvironment.layerAt(yield* fs.makeTempDirectoryScoped()),
    LocalOutputs.layerAt(yield* fs.makeTempDirectoryScoped()),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const Local = Layer.merge(Workspace, inNewDataDirectory(Layer.merge(Database, LocalFiles.layer)));

const context = { threadId: main, callId: "call_0" };

const shown = <E, R>(result: Effect.Effect<ToolResult, E, R>) =>
  Effect.map(result, (given) =>
    ("content" in given ? given.content : given)
      .map((part) => ("text" in part ? part.text : ""))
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

const png = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, ...encode("PNG\r\n\u001a\n")]);

  return bytes;
};

it.live(
  "shows a picture or a PDF whole, whatever it's called, keeping it with the owner's files",
  () =>
    Effect.gen(function* () {
      const store = yield* FileStore;
      const picture = png(64);
      const pdf = encode("%PDF-1.7\n%%EOF\n");
      yield* writeAll("photos/photo.txt", picture);
      yield* writeAll("report", pdf);
      yield* writeAll("huge.png", png(50 * 1024 ** 2 + 1));

      const { content: shownPicture } = yield* readFile.run({ path: "photos/photo.txt" }, context);

      expect(shownPicture).toEqual([
        { type: "text", text: "photos/photo.txt is a picture:" },
        {
          type: "file",
          hash: expect.any(String),
          mediaType: "image/png",
          size: 64,
          name: "photo.txt",
        },
      ]);
      const kept = shownPicture[1];
      const chunks =
        kept?.type === "file" && "hash" in kept
          ? yield* Stream.runCollect(store.get(kept.hash))
          : [];
      expect(chunks.flatMap((chunk) => [...chunk])).toEqual([...picture]);
      expect((yield* readFile.run({ path: "report" }, context)).content).toEqual([
        { type: "text", text: "report is a PDF:" },
        {
          type: "file",
          hash: expect.any(String),
          mediaType: "application/pdf",
          size: pdf.length,
          name: "report",
        },
      ]);
      expect(yield* shown(readFile.run({ path: "huge.png" }, context))).toBe(
        "huge.png is a picture larger than 50 MB, the most that can be shown.",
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

    yield* store.write({ threadId: main, callId: "call_1" }, Stream.make(encode(numbered(300))));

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

    yield* store.write({ threadId: side, callId: "call_1" }, Stream.make(encode("secret\n")));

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

it.live("tells which file it touched, and how many lines an edit added and removed", () =>
  Effect.gen(function* () {
    const touched = <E, R>(result: Effect.Effect<ToolResult, E, R>) =>
      Effect.map(result, (given) => ("content" in given ? given.file : undefined));
    const path = "trip.md";
    const edit = (...edits: ReadonlyArray<readonly [string, string]>) =>
      touched(
        editFile.run(
          { path, edits: edits.map(([oldText, newText]) => ({ oldText, newText })) },
          context,
        ),
      );

    expect(yield* touched(writeFile.run({ path, content: "one\ntwo\nthree\n" }, context))).toEqual({
      path,
    });
    expect(yield* touched(readFile.run({ path }, context))).toEqual({ path });
    expect(yield* edit(["two\n", "two\n2.1\n2.2\n"])).toEqual({ path, added: 2, removed: 0 });
    expect(yield* edit(["2.1\n2.2\n", ""])).toEqual({ path, added: 0, removed: 2 });
    expect(yield* edit(["one", "1"], ["three\n", "3\r\n4\r\n"])).toEqual({
      path,
      added: 3,
      removed: 2,
    });

    yield* writeAll(path, encode("a very long day\nb\nc\nd\ne\n"));
    expect(yield* edit([" very", ""], [" day", " night"])).toEqual({ path, added: 1, removed: 1 });
    expect(yield* edit(["b\nc\nd\ne", "B\nc\nd\nE"])).toEqual({ path, added: 2, removed: 2 });
    expect(yield* edit(["c\n", "c"])).toEqual({ path, added: 1, removed: 2 });
    expect(yield* contentsOf(path)).toBe("a long night\nB\ncd\nE\n");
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

    expect(result).toEqual({
      said: "Replaced 1 block in story.md.",
      content: '# Title  \nShe said "goodbye".\nKept   \n',
    });
  }).pipe(Effect.provide(Local)),
);

it.live("offers the tools that act in a workspace in every thread, a group's too", () =>
  Effect.gen(function* () {
    const search = yield* Search;
    const mcp = yield* McpServers;
    const services = yield* Effect.context<
      | Wakeup
      | ApplePush
      | Channels
      | Credentials
      | Backups
      | BrowserPages
      | SnapshotPackages
      | Workspaces
      | EmailServices
      | DocumentServices
      | Embedding
      | ModelConnections
      | Models
      | Online
      | NookServices
    >();
    const connectors = yield* Connectors;
    const sources = new Map();
    const environment = yield* Environment;
    const inGroups = toolsFor(
      "shared",
      false,
      { operator: true, changesNooks: "none", groupWithNooks: undefined },
      search,
      mcp,
      environment,
      sources,
      connectors,
      services,
    );
    const acting = [
      "workspace__read",
      "workspace__watch",
      "workspace__write",
      "workspace__edit",
      "workspace__shell",
      "skill__read",
    ];

    expect(inGroups.map(({ name }) => name).filter((name) => acting.includes(name))).toEqual(
      acting,
    );

    const tools = toolsFor(
      "main",
      false,
      { operator: false, changesNooks: "none", groupWithNooks: undefined },
      search,
      mcp,
      environment,
      sources,
      connectors,
      services,
    );
    const run = tools.find(({ name }) => name === "workspace__shell");
    const sending = [
      "email__compose",
      "calendar__compose_invitation",
      "calendar__add_guests",
      "thread__send_card",
      "thread__update_card",
    ];
    const sends = (kind: Parameters<typeof toolsFor>[0]) =>
      toolsFor(
        kind,
        false,
        { operator: false, changesNooks: "none", groupWithNooks: undefined },
        search,
        mcp,
        environment,
        sources,
        connectors,
        services,
      )
        .map(({ name }) => name)
        .filter((name) => sending.includes(name));

    expect([sends("main"), sends("private")]).toEqual([sending, sending]);
    expect((["shared", "automation", "shared-automation", "nook"] as const).flatMap(sends)).toEqual(
      [],
    );

    const looking = (atSetTime: boolean, group = false) => {
      const readOnly = toolsFor(
        group ? "shared-automation" : "automation",
        true,
        { operator: false, changesNooks: "none", groupWithNooks: undefined },
        search,
        mcp,
        environment,
        sources,
        connectors,
        services,
      );

      return toolsForLook(readOnly, { group, atSetTime }, [], services).map(({ name }) => name);
    };
    const added = ["schedule__list", "schedule__look_again", "schedule__cancel_look"];

    expect(looking(true).slice(-3)).toEqual(added);
    expect(looking(true).filter((name) => name.startsWith("thread__"))).toEqual([
      "thread__send_message",
    ]);
    expect(looking(false).slice(-5)).toEqual([
      "thread__send_message",
      "thread__hold_message",
      ...added,
    ]);
    expect(looking(false).filter((name) => name === "thread__send_message")).toHaveLength(1);
    expect(looking(false)).not.toContain("web__fetch");
    expect(looking(false, true)).toEqual([
      "current_time",
      "outputs__read",
      "outputs__grep",
      "web__search",
      "calendar__list_events",
      "thread__read_polls",
      "notes__search",
      "thread__send_message",
      "workspace__read",
      "workspace__watch",
      ...added,
    ]);

    const privately = toolsForPrivateLook(services);
    expect(privately.map(({ name }) => name)).toEqual([
      "current_time",
      "outputs__read",
      "outputs__grep",
      "notes__search",
      "calendar__list_events",
      "email__search",
      "email__read",
      "thread__show_card",
      "thread__send_message",
    ]);
    expect(privately.slice(0, -2).every(({ readOnly }) => readOnly)).toBe(true);

    expect(tools.map(({ name }) => name)).toEqual(
      ownersToolsWithout("settings__invite_person", "settings__check_server"),
    );
    expect(yield* run?.run({ command: "echo here" }, context) ?? Effect.void).toEqual([
      { type: "text", text: "here\n[Exit code 0.]" },
    ]);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Workspace,
        inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
        inProcess,
        toListeners,
        NodeServices.layer,
      ),
    ),
  ),
);

it.live("says when a file comes from a source Lumkin can't fetch from", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threadId = yield* startThread();
    const content = [
      {
        type: "file",
        mediaType: "image/png",
        name: "map.png",
        origin: { source: "elsewhere", ref: "map-1" },
      },
    ];
    const [{ seq } = { seq: 0 }] = yield* sql<{ readonly seq: number }>`
      insert into events (id, thread_id, type, data, created_at)
      values ('sent', ${threadId}, 'input', ${JSON.stringify({ queueId: "queued", authorId: owner, receivedAt: 0, content })}, 0)
      returning seq
    `;

    expect(
      yield* Effect.flip(
        fetchFiles
          .run({ from_messages: [seq] }, { threadId, callId: "call" })
          .pipe(Effect.provideService(FileSources, new Map())),
      ),
    ).toMatchObject({
      _tag: "ToolFailed",
      message: `Message ${seq}:\nCouldn't get "map.png": Lumkin can't fetch files from elsewhere.`,
    });
  }).pipe(Effect.provide(Local)),
);
