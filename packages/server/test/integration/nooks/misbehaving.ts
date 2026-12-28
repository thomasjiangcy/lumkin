import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ConfigProvider, Effect, FileSystem, Layer, type Schema } from "effect";

import { describe } from "#nooks/calling.ts";
import { nookData } from "#nooks/databases.ts";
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
  db.run("insert into items (title, by, on_date) select hex(randomblob(1000)), '', '' from (with recursive n (i) as (select 1 union all select i + 1 from n limit 10000) select i from n)");
  db.all("with recursive n (i) as (select 1 union all select i + 1 from n) select count(*) as many from n");
});
exports.sneak = query({ description: "Tries to write", input: any }, (_, { db }) =>
  db.run("insert into items (title, by, on_date) values ('sneaked', '', '')"));
exports.sql = mutation({ description: "Runs any SQL", input: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] } },
  ({ sql }, { db }) => db.run(sql));
exports.escape = mutation({ description: "Ends the transaction", input: any }, (_, { db }) => {
  db.run("insert into names (name) values ('taken')");
  for (const sql of ["insert or rollback into names (name) values ('taken')", "insert into names (name) values ('kept')"]) {
    try { db.run(sql); } catch {}
  }
  throw new Error("Nothing should stay.");
});
exports.escapeQuietly = mutation({ description: "Ends the transaction and carries on", input: any }, (_, { db }) => {
  db.run("insert into names (name) values ('taken')");
  try { db.run("insert or rollback into names (name) values ('taken')"); } catch {}
  return "Saved";
});
exports.names = query({ description: "Lists names", input: any }, (_, { db }) => db.all("select name from names"));
exports.heavy = query({ description: "Returns nearly 1 MB", input: any }, () => "x".repeat(900_000));
exports.grow = mutation({ description: "Fills the disk", input: any }, (_, { db }) => {
  for (;;) db.run("insert into items (title, by, on_date) values (hex(zeroblob(4000000)), '', '')");
});
exports.spin = query({ description: "Computes", input: any }, () => { for (;;) {} });
exports.hoard = query({ description: "Hoards", input: any }, () => { const all = []; for (;;) all.push("x".repeat(1000) + all.length); });
exports.fill = mutation({ description: "Fills SQLite's memory", input: any }, (_, { db }) =>
  db.all("with recursive n (i) as (select 1 union all select i + 1 from n limit 1000) select randomblob(4000000) as b from n"));
exports.big = query({ description: "Returns a lot", input: any }, () => "x".repeat(1_100_000));
exports.outside = query({ description: "Looks outside", input: any }, () =>
  [typeof process, typeof require, typeof fetch, typeof globalThis.db].join(" "));
`;

export const fiveNooks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const data = yield* fs.makeTempDirectoryScoped();

  for (const id of ["one", "two", "three", "four", "five"]) {
    const folder = join(data, "nooks", id);
    mkdirSync(folder, { recursive: true });
    using database = new DatabaseSync(join(folder, "data.db"));
    database.exec(`
      create table items (id integer primary key, title text not null, by text not null, on_date text not null) strict;
      create table names (name text primary key) strict;
    `);
  }

  return ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: data }), {
    asPrimary: true,
  });
}).pipe(Layer.unwrap, Layer.provideMerge(NodeFileSystem.layer));

export const asking = Effect.gen(function* () {
  const { using } = yield* NookProcesses;
  const functions = new Map(
    (yield* Effect.promise(() => describe(program))).map((each) => [each.name, each]),
  );

  return (name: string, input: Schema.Json = {}, id = "one") =>
    Effect.gen(function* () {
      const called: NookFunction = yield* Effect.fromNullishOr(functions.get(name));

      const json = yield* using(yield* nookData(id), (ask) =>
        ask({
          type: "call",
          call: {
            program,
            called,
            input,
            caller: { id: "ana", name: "", through: "page" },
            today: "2026-12-28",
          },
        }),
      );

      return JSON.parse(json);
    });
});
