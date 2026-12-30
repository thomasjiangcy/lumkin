import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { databaseBlocks } from "#backups/database-blocks.ts";
import { inFile } from "../home.ts";
import { joinBlocks } from "./restoring.ts";

const setUp = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped();
  const data = join(root, "data");
  const blocks = join(root, "blocks");
  const file = join(data, "people/her/lumkin.db");
  const kept = join(blocks, "people/her/lumkin.db");

  mkdirSync(join(data, "people/her"), { recursive: true });
  yield* inFile(file, (database) =>
    database.exec(
      `pragma journal_mode = wal;
       create table things (id integer primary key, words);
       with recursive n(i) as (select 1 union all select i + 1 from n where i < 5000)
       insert into things (words) select randomblob(1000) from n`,
    ),
  );
  const joined = <A>(use: (database: DatabaseSync) => A) =>
    Effect.suspend(() => {
      const whole = join(root, "joined.db");

      rmSync(whole, { force: true });
      joinBlocks(kept, whole);

      return inFile(whole, use);
    });

  return { copy: yield* databaseBlocks(data, blocks, join(root, "copy.db")), file, joined, kept };
});

const written = (folder: string) =>
  new Map(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path, statSync(path, { bigint: true }).mtimeNs]),
  );

const soundAndCounted = (database: DatabaseSync) => ({
  ...database.prepare("pragma integrity_check").get(),
  ...database.prepare("select count(*) as n from things").get(),
});

it.live("rewrites only the blocks that changed", () =>
  Effect.gen(function* () {
    const { copy, file, joined, kept } = yield* setUp;

    expect(yield* copy).toEqual({ copied: [file], failed: [] });
    const before = written(kept);

    expect(before.size).toBeGreaterThan(300);
    yield* copy;
    expect(written(kept)).toEqual(before);

    yield* inFile(file, (database) =>
      database.exec("update things set words = randomblob(1000) where id = 2500"),
    );
    yield* copy;
    const changed = [...written(kept)].filter(([path, time]) => before.get(path) !== time);

    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThan(5);
    expect(yield* joined(soundAndCounted)).toEqual({ integrity_check: "ok", n: 5000 });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("drops the blocks a database no longer has", () =>
  Effect.gen(function* () {
    const { copy, file, joined, kept } = yield* setUp;

    yield* copy;
    yield* inFile(file, (database) => database.exec("delete from things where id > 100; vacuum"));
    yield* copy;
    expect(yield* joined(soundAndCounted)).toEqual({ integrity_check: "ok", n: 100 });
    expect(written(kept).size).toBeLessThan(20);

    rmSync(file);
    expect(yield* copy).toEqual({ copied: [], failed: [] });
    expect(existsSync(kept)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
