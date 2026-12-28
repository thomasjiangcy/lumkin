import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, FileSystem, Layer, Schema } from "effect";

import { describe } from "#nooks/calling.ts";
import type { NookFunction } from "#nooks/functions.ts";
import { NookProcesses } from "#nooks/processes.ts";

const program = `
const any = { type: "object" };
exports.items = query({ description: "Lists items", input: any }, (_, { db }) =>
  db.all("select id, title, by, on_date from items order by id"));
exports.add = mutation({
  description: "Adds one",
  input: { type: "object", properties: { title: { type: "string", minLength: 1 }, note: { type: "string" } }, required: ["title"] },
}, ({ title }, { db, caller, today }) =>
  db.run("insert into items (title, by, on_date) values (?, ?, ?)", title, caller.id + " " + caller.through, today));
exports.addAndThrow = mutation({ description: "Throws", input: any }, (_, { db }) => {
  db.run("insert into items (title, by, on_date) values ('half', '', '')");
  throw new Error("It's already on the list.");
});
exports.addForever = mutation({ description: "Never ends", input: any }, (_, { db }) => {
  db.run("insert into items (title, by, on_date) values ('stuck', '', '')");
  db.all("with recursive n (i) as (select 1 union all select i + 1 from n) select count(*) as many from n");
});
exports.sneak = query({ description: "Tries to write", input: any }, (_, { db }) =>
  db.run("insert into items (title, by, on_date) values ('sneaked', '', '')"));
exports.sql = mutation({ description: "Runs any SQL", input: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] } },
  ({ sql }, { db }) => db.run(sql));
exports.spin = query({ description: "Computes", input: any }, () => { for (;;) {} });
exports.hoard = query({ description: "Hoards", input: any }, () => { const all = []; for (;;) all.push("x".repeat(1000) + all.length); });
exports.fill = mutation({ description: "Fills SQLite's memory", input: any }, (_, { db }) =>
  db.all("with recursive n (i) as (select 1 union all select i + 1 from n limit 100000) select i, randomblob(20000) as b from n order by b"));
exports.big = query({ description: "Returns a lot", input: any }, () => "x".repeat(1_100_000));
exports.outside = query({ description: "Looks outside", input: any }, () =>
  [typeof process, typeof require, typeof fetch, typeof globalThis.db].join(" "));
`;

const here = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const data = yield* fs.makeTempDirectoryScoped();

  for (const id of ["one", "two", "three", "four", "five"]) {
    const folder = join(data, "nooks", id);
    mkdirSync(folder, { recursive: true });
    using database = new DatabaseSync(join(folder, "data.db"));
    database.exec(
      "create table items (id integer primary key, title text not null, by text not null, on_date text not null) strict",
    );
  }

  return ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: data }), {
    asPrimary: true,
  });
}).pipe(Layer.unwrap, Layer.provideMerge(NodeFileSystem.layer));

const Processes = NookProcesses.layer.pipe(Layer.provide(here));

const asking = Effect.gen(function* () {
  const { using } = yield* NookProcesses;
  const functions = new Map(
    (yield* Effect.promise(() => describe(program))).map((each) => [each.name, each]),
  );

  return (name: string, input: Schema.Json = {}, id = "one") =>
    Effect.gen(function* () {
      const called: NookFunction = yield* Effect.fromNullishOr(functions.get(name));

      const json = yield* using(id, (ask) =>
        ask({
          type: "call",
          call: {
            program,
            called,
            input,
            caller: { id: "ana", through: "page" },
            today: "2026-12-28",
          },
        }),
      );

      return JSON.parse(json);
    });
});

it.live("reads and writes, and tells a function who is asking and what day it is", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    expect(yield* ask("items")).toEqual([]);
    expect(yield* ask("add", { title: "Milk" })).toEqual({ changes: 1, lastId: 1 });
    expect(yield* ask("items")).toEqual([
      { id: 1, title: "Milk", by: "ana page", on_date: "2026-12-28" },
    ]);
    expect(yield* ask("outside")).toBe("undefined undefined undefined undefined");
  }).pipe(Effect.provide(Processes)),
);

it.live("saves nothing when a function throws, and passes on what it said", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    expect(yield* Effect.flip(ask("addAndThrow"))).toMatchObject({
      message: "It's already on the list.",
    });
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("stops what takes too long, even in the middle of writing, and goes on after", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    yield* ask("add", { title: "Milk" });
    expect(yield* Effect.flip(ask("addForever"))).toMatchObject({
      message: "It took longer than 1s, so it was stopped.",
    });
    expect((yield* ask("items")).map(({ title }: { title: string }) => title)).toEqual(["Milk"]);
  }).pipe(
    Effect.provide(
      NookProcesses.layerWith({ call: Duration.seconds(1) }).pipe(Layer.provide(here)),
    ),
  ),
);

it.live("stops what uses too much memory or computes too much, and returns too much", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    yield* Effect.forEach(
      [
        ["one", "fill", "It used too much memory, so it was stopped."],
        ["two", "hoard", "It used too much memory."],
        ["three", "spin", "It computed for too long."],
        ["four", "big", "It returned more than 1 MB. Return less at once."],
      ] as const,
      ([id, name, message]) =>
        Effect.gen(function* () {
          expect(yield* Effect.flip(ask(name, {}, id)), name).toMatchObject({ message });
          expect(yield* ask("items", {}, id)).toEqual([]);
        }),
      { concurrency: "unbounded" },
    );
  }).pipe(Effect.provide(Processes)),
);

it.live("only lets functions touch rows, and queries only read them", () =>
  Effect.gen(function* () {
    const ask = yield* asking;
    const refused = { message: expect.stringContaining("can only read") };

    expect(yield* Effect.flip(ask("sneak"))).toMatchObject(refused);
    for (const sql of [
      "attach database '/tmp/other.db' as other",
      "pragma journal_mode = wal",
      "commit",
      "drop table items",
      "create table more (id integer)",
      "alter table items add column more text",
      "create trigger t after insert on items begin select 1; end",
      "vacuum into '/tmp/copy.db'",
    ]) {
      expect(yield* Effect.flip(ask("sql", { sql })), sql).toMatchObject({
        _tag: "NookFailed",
      });
    }
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("refuses input that doesn't fit before running anything", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    for (const [input, says] of [
      [{}, 'Missing key at ["title"]'],
      [{ title: "" }, "length of at least 1"],
      [{ title: 3 }, "Expected string"],
      [{ title: "Milk", nots: "typo" }, '["nots"]'],
      ["Milk", "Expected"],
    ] as const) {
      expect(yield* Effect.flip(ask("add", input)), says).toMatchObject({
        message: expect.stringContaining(says),
      });
    }
    expect(yield* ask("items")).toEqual([]);
  }).pipe(Effect.provide(Processes)),
);

it.live("keeps calls in order, and finishes one nobody waits for anymore", () =>
  Effect.gen(function* () {
    const ask = yield* asking;
    const titles = Array.from({ length: 12 }, (_, index) => `Item ${index}`);

    yield* Effect.forEach(titles, (title) => ask("add", { title }), {
      concurrency: "unbounded",
    });
    yield* ask("add", { title: "Left behind" }).pipe(Effect.timeoutOption("1 millis"));
    expect((yield* ask("items")).map(({ title }: { title: string }) => title)).toEqual([
      ...titles,
      "Left behind",
    ]);
  }).pipe(Effect.provide(Processes)),
);

it.live("serves more nooks than it keeps processes for", () =>
  Effect.gen(function* () {
    const ask = yield* asking;
    const ids = ["one", "two", "three", "four", "five"];

    for (const round of [1, 2]) {
      yield* Effect.forEach(ids, (id) => ask("add", { title: `${id} ${round}` }, id), {
        concurrency: "unbounded",
      }).pipe(Effect.timeout(Duration.seconds(8)));
    }
    for (const id of ids) {
      expect(yield* ask("items", {}, id)).toHaveLength(2);
    }
  }).pipe(Effect.provide(Processes)),
);

it.live("starts again after its process rested or was killed", () =>
  Effect.gen(function* () {
    const ask = yield* asking;

    yield* ask("add", { title: "Milk" });
    yield* Effect.sleep(300);
    expect(yield* ask("items")).toHaveLength(1);
  }).pipe(
    Effect.provide(
      NookProcesses.layerWith({ idle: Duration.millis(50) }).pipe(Layer.provide(here)),
    ),
  ),
);
