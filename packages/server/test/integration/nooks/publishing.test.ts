import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Option } from "effect";
import { SqlClient } from "effect/sql";

import { nookFolder, NookDatabases } from "#nooks/databases.ts";
import { nooksOf } from "#nooks/nooks.ts";
import { dataBackThen, goBackTo, publishNook, tryNook } from "#nooks/publishing.ts";
import { liveVersion, versions } from "#nooks/versions.ts";
import { asOwner, Publishing, publishingIn, startThings, withColumn } from "./publishing-things.ts";
import { things } from "./sample-nook.ts";

const seqs = (id: string) =>
  Effect.gen(function* () {
    const { open } = yield* NookDatabases;

    return (yield* Effect.provideService(versions(), SqlClient.SqlClient, yield* open(id))).map(
      ({ seq, summary, live }) => `${seq} ${summary}${live === 1 ? ", live" : ""}`,
    );
  }).pipe(Effect.scoped);

it.live("publishes a nook, then a change that keeps what's in it", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;

    yield* call("addItem", { title: "Milk" });
    const second = yield* publishNook(id, ownerId, {
      files: withColumn(things, "place"),
      basedOn: first,
      summary: "Added places",
      threadId: null,
    });

    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", place: null }]);
    expect(yield* seqs(id)).toEqual([`${second} Added places, live`, `${first} Made it`]);
    expect((yield* nooksOf(ownerId))[0]?.changedAt).toBeGreaterThan(0);
  }).pipe(Effect.provide(Publishing)),
);

it.live("goes back with what's been added since, or to the data from then", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const titles = Effect.map(call("items", { done: false }), (items) =>
      items.map(({ title }: { title: string }) => title),
    );

    yield* call("addItem", { title: "Milk" });
    const second = yield* publishNook(id, ownerId, {
      files: withColumn(things, "place"),
      basedOn: first,
      summary: "Added places",
      threadId: null,
    });
    yield* call("addItem", { title: "Bread" });

    yield* goBackTo(id, first, { withData: false });
    expect(yield* titles).toEqual(["Milk", "Bread"]);
    expect(yield* call("items", { done: false })).not.toMatchObject([{ place: null }, {}]);
    yield* call("addItem", { title: "Eggs" });

    expect(Option.getOrThrow(yield* dataBackThen(id, first))).toMatchObject({
      tables: [{ table: "items", now: 3, before: 1 }],
    });
    yield* goBackTo(id, second, { withData: false });
    yield* goBackTo(id, first, { withData: true });
    expect(yield* titles).toEqual(["Milk"]);

    yield* goBackTo(id, second, { withData: true });
    expect(yield* titles).toEqual(["Milk", "Bread", "Eggs"]);
    expect(yield* Effect.flip(goBackTo(id, second, { withData: true }))).toMatchObject({
      why: "It's already on that version.",
    });
    expect(yield* Effect.flip(goBackTo(id, 99, { withData: false }))).toMatchObject({
      why: "There's no such version.",
    });
  }).pipe(Effect.provide(Publishing)),
);

it.live("can take another way after going back, without mixing up the tables", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const publish = (files: Record<string, string>, basedOn: number) =>
      publishNook(id, ownerId, { files, basedOn, summary: "Changed", threadId: null });

    const second = yield* publish(withColumn(things, "place"), first);
    yield* goBackTo(id, first, { withData: false });
    expect(yield* Effect.flip(publish(withColumn(things, "shop"), first))).toMatchObject({
      problems: ["migrations/0002.sql was published before, so it can't change. Add a new file."],
    });

    yield* goBackTo(id, second, { withData: false });
    yield* goBackTo(id, first, { withData: true });
    const third = yield* publish(withColumn(things, "shop"), first);
    yield* call("addItem", { title: "Milk" });
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", shop: null }]);

    expect(yield* Effect.flip(goBackTo(id, second, { withData: false }))).toMatchObject({
      why: "That version only works with its own data. Go back with the data too.",
    });
    yield* goBackTo(id, second, { withData: true });
    expect(yield* call("items", { done: false })).toEqual([]);
    yield* goBackTo(id, third, { withData: true });
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", shop: null }]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("moves on again to a version whose tables the data doesn't have yet", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const second = yield* publishNook(id, ownerId, {
      files: withColumn(things, "place"),
      basedOn: first,
      summary: "Added places",
      threadId: null,
    });

    yield* goBackTo(id, first, { withData: true });
    yield* call("addItem", { title: "Milk" });
    yield* goBackTo(id, second, { withData: false });
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", place: null }]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("publishes nothing that's broken, out of date or without notes", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const refusal = (
      files: Record<string, string>,
      { basedOn = first, nothingToAdd = false } = {},
    ) =>
      publishNook(id, ownerId, {
        files,
        basedOn,
        nothingToAdd,
        summary: "Changed",
        threadId: null,
      }).pipe(
        Effect.flip,
        Effect.map((error) => ("problems" in error ? error.problems.join("\n") : error.message)),
      );
    const { "notes.md": _, ...withoutNotes } = things;
    const changed = withColumn(things, "place");

    expect(yield* refusal(withoutNotes)).toContain("notes.md is missing");
    expect(yield* refusal({ ...things, "notes.md": "x".repeat(4001) })).toContain("Shorten");
    expect(yield* refusal(things)).toContain("notes.md is as it was");
    expect(yield* refusal(changed, { basedOn: 9 })).toContain("published another version");
    expect(yield* refusal({ ...changed, "page.css": ".x { color: #bbb; }" })).toContain("#bbb");
    expect(yield* refusal({ ...changed, "migrations/0002.sql": "drop table items;" })).toContain(
      "only add",
    );
    expect(yield* seqs(id)).toEqual([`${first} Made it, live`]);
    expect(yield* call("items", { done: false })).toEqual([]);

    yield* publishNook(id, ownerId, {
      files: things,
      basedOn: first,
      nothingToAdd: true,
      summary: "Tidied",
      threadId: null,
    });
  }).pipe(Effect.provide(Publishing)),
);

it.live("only lets one of two changes made at once through", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const outcomes = yield* Effect.forEach(
      ["place", "shop"],
      (column) =>
        Effect.exit(
          publishNook(id, ownerId, {
            files: withColumn(things, column),
            basedOn: first,
            summary: column,
            threadId: null,
          }),
        ),
      { concurrency: "unbounded" },
    );

    expect(outcomes.map(({ _tag }) => _tag).toSorted()).toEqual(["Failure", "Success"]);
    expect(yield* seqs(id)).toHaveLength(2);
    expect(yield* call("items", { done: false })).toEqual([]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("tries a change on a copy, so its data stays as it was", () =>
  Effect.gen(function* () {
    const { id, ownerId, call } = yield* startThings;

    yield* call("addItem", { title: "Milk" });
    const { problems, results } = yield* tryNook(id, ownerId, {
      files: withColumn(things, "place"),
      calls: [
        { name: "addItem", input: { title: "Bread" } },
        { name: "items", input: { done: false } },
      ],
    });

    expect(problems).toEqual([]);
    expect(results[1]).toMatchObject({ returned: [{ title: "Milk" }, { title: "Bread" }] });
    expect(yield* call("items", { done: false })).toHaveLength(1);
  }).pipe(Effect.provide(Publishing)),
);

it.live("keeps the ten newest copies of its data", () =>
  Effect.gen(function* () {
    const { id, ownerId, first } = yield* startThings;
    const folder = yield* nookFolder(id);
    let basedOn = first;

    for (const _ of Array.from({ length: 12 })) {
      basedOn = yield* publishNook(id, ownerId, {
        files: things,
        basedOn,
        nothingToAdd: true,
        summary: "Again",
        threadId: null,
      });
    }
    const copies = readdirSync(join(folder, "data-backups"));

    expect(copies).toHaveLength(10);
    expect(copies.some((name) => name.endsWith(`-v${first}.db`))).toBe(false);
    expect(copies.some((name) => name.endsWith(`-v${basedOn - 1}.db`))).toBe(true);
    expect(Option.isNone(yield* dataBackThen(id, first))).toBe(true);
    expect(yield* Effect.flip(goBackTo(id, first, { withData: true }))).toMatchObject({
      why: "Its data from then isn't kept anymore.",
    });
  }).pipe(Effect.provide(Publishing)),
);

const changing = fileURLToPath(new URL("changing-forever.ts", import.meta.url));

const killedAfter = Effect.fnUntraced(function* (directory: string, delay: number) {
  const child = spawn(process.execPath, [changing, directory], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let said = "";

  yield* Effect.callback<void>((resume) => {
    child.stdout.on("data", (text) => {
      said += text;
      if (said.includes("started")) {
        resume(Effect.void);
      }
    });
    child.once("exit", () => resume(Effect.void));
  });
  yield* Effect.sleep(delay);
  child.kill("SIGKILL");
  yield* Effect.promise(() => exited);

  return said;
});

it.live("works on the old or the new version, with nothing lost, wherever it was cut off", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const outcomes = yield* Effect.forEach(
      Array.from({ length: 16 }, (_, index) => index * 80),
      Effect.fnUntraced(function* (delay) {
        const directory = yield* fs.makeTempDirectoryScoped();
        const said = yield* killedAfter(directory, delay);
        const [, id = "", ownerId = ""] = /^started (\S+) (\S+)$/m.exec(said) ?? [];
        const kept = [...said.matchAll(/^kept (.+)$/gm)].map(([, title]) => title);

        return yield* Effect.gen(function* () {
          const { open } = yield* NookDatabases;
          const sql = yield* open(id);
          const live = Option.getOrThrow(
            yield* Effect.provideService(liveVersion(), SqlClient.SqlClient, sql),
          );
          const call = asOwner(id, ownerId);
          const titles = (yield* call("items", { done: false })).map(
            ({ title }: { title: string }) => title,
          );
          yield* call("addItem", { title: "After" });
          const folder = yield* nookFolder(id);
          using data = new DatabaseSync(join(folder, "data.db"));

          expect(titles).toEqual(expect.arrayContaining(kept));
          expect(existsSync(join(folder, "data-waiting.db"))).toBe(false);
          expect(data.prepare("pragma integrity_check").get()).toEqual({ integrity_check: "ok" });
          yield* publishNook(id, ownerId, {
            files: live.files,
            basedOn: live.seq,
            nothingToAdd: true,
            summary: "After",
            threadId: null,
          }).pipe(
            Effect.catchTag("CantPublish", ({ problems }) =>
              Effect.sync(() => expect(problems.join()).toContain("was published before")),
            ),
          );

          return { live: live.seq, times: kept.length };
        }).pipe(Effect.scoped, Effect.provide(publishingIn(directory)));
      }),
      { concurrency: 6 },
    );

    expect(new Set(outcomes.map(({ live }) => live)).size).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
