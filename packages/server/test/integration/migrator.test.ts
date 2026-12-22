import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { SqlClient } from "effect/sql";

import { databaseWith } from "#database/database.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";

const Files = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const open = (directory: string, migrations: ReadonlyArray<Migration>) =>
  databaseWith(migrations).pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );

const temporaryDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped();
});

const start = (directory: string, migrations: ReadonlyArray<Migration>) =>
  Effect.void.pipe(Effect.provide(open(directory, migrations)));

const appliedNames = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ name: string }>`select name from migrations order by id`;

  return rows.map(({ name }) => name);
});

const person: Migration = {
  name: "0001_person",
  statements: [
    "create table person (id integer primary key) strict",
    "insert into person values (1)",
  ],
};

const pet: Migration = {
  name: "0002_pet",
  statements: [
    "create table pet (person_id integer not null references person (id) on delete cascade) strict",
    "insert into pet values (1)",
  ],
};

const named: Migration = {
  name: "0003_person_name",
  statements: [
    "create table person_new (id integer primary key, name text not null) strict",
    "insert into person_new select id, 'unknown' from person",
    "drop table person",
    "alter table person_new rename to person",
  ],
};

it.live("applies each migration once, in order", () =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory;

    yield* start(directory, [person]);
    yield* start(directory, [person, pet]);

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* appliedNames).toEqual(["0001_person", "0002_pet"]);
      expect(yield* sql`select id from person`).toEqual([{ id: 1 }]);
    }).pipe(Effect.provide(open(directory, [person, pet])));
  }).pipe(Effect.provide(Files)),
);

for (const { change, migrations, message } of [
  {
    change: "edited",
    migrations: [{ ...person, statements: ["create table person (id text) strict"] }, pet],
    message: 'Migration "0001_person" has changed since it was applied.',
  },
  {
    change: "renamed",
    migrations: [{ ...person, name: "0001_human" }, pet],
    message: 'Expected migration 1 to be "0001_human", but "0001_person" was applied.',
  },
  {
    change: "removed",
    migrations: [person],
    message: 'The database is newer than this version of Lumkin: it has "0002_pet".',
  },
  {
    change: "added before another",
    migrations: [person, named, pet],
    message: 'Expected migration 2 to be "0003_person_name", but "0002_pet" was applied.',
  },
]) {
  it.live(`refuses to start when an applied migration was ${change}`, () =>
    Effect.gen(function* () {
      const directory = yield* temporaryDirectory;
      yield* start(directory, [person, pet]);

      const error = yield* start(directory, migrations).pipe(Effect.flip);

      expect(error).toMatchObject({ _tag: "MigrationError", message });
    }).pipe(Effect.provide(Files)),
  );
}

it.live("changes nothing when any migration fails", () =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory;
    const broken = {
      ...named,
      statements: [...named.statements, "insert into missing values (1)"],
    };
    yield* start(directory, [person]);

    yield* start(directory, [person, pet, broken]).pipe(Effect.flip);

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* appliedNames).toEqual(["0001_person"]);
      expect(yield* sql`select * from person`).toEqual([{ id: 1 }]);
      expect(yield* sql`select name from sqlite_schema where name = 'pet'`).toEqual([]);
    }).pipe(Effect.provide(open(directory, [person])));

    yield* start(directory, [person, pet, named]);
  }).pipe(Effect.provide(Files)),
);

it.live("keeps rows that refer to a table while it is rebuilt", () =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory;
    yield* start(directory, [person, pet]);

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* sql`select * from person`).toEqual([{ id: 1, name: "unknown" }]);
      expect(yield* sql`select * from pet`).toEqual([{ person_id: 1 }]);

      yield* sql`insert into pet values (2)`.pipe(Effect.flip);
    }).pipe(Effect.provide(open(directory, [person, pet, named])));
  }).pipe(Effect.provide(Files)),
);

it.live("refuses a migration that leaves rows pointing at nothing", () =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory;
    const forgets: Migration = { name: "0003_forget", statements: ["delete from person"] };
    yield* start(directory, [person, pet]);

    const error = yield* start(directory, [person, pet, forgets]).pipe(Effect.flip);

    expect(error).toMatchObject({
      message: 'Migration "0003_forget" leaves 1 rows pointing at nothing.',
    });
  }).pipe(Effect.provide(Files)),
);

it.live("backs up existing data so that an older version can use it again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* temporaryDirectory;
    const backups = path.join(directory, "backups");

    yield* start(directory, [person]);
    expect(yield* fs.exists(backups)).toBe(false);

    yield* start(directory, [person, pet]);
    yield* start(directory, [person, pet]);
    const [backup, ...others] = yield* fs.readDirectory(backups);

    expect(backup).toMatch(/^\d+-before-0002_pet\.db$/);
    expect(others).toEqual([]);

    const restored = yield* temporaryDirectory;
    yield* fs.copyFile(path.join(backups, `${backup}`), path.join(restored, "lumkin.db"));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* appliedNames).toEqual(["0001_person"]);
      expect(yield* sql`select id from person`).toEqual([{ id: 1 }]);
    }).pipe(Effect.provide(open(restored, [person])));
  }).pipe(Effect.provide(Files)),
);

it.live("puts automations made before they had a thread in main, with their runs", () =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory;

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      yield* sql`insert into threads (created_at) values (0)`;
      yield* sql`insert into automations (instructions, trigger, deleted_at, created_at, changed_at)
        values ('Kept.', '{}', null, 0, 0), ('Deleted.', '{}', 5, 0, 0)`;
      yield* sql`insert into automation_runs (automation_id, thread_id, due_at, created_at)
        values (1, 2, 0, 0)`;
    }).pipe(Effect.provide(open(directory, migrations.slice(0, 4))));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(
        yield* sql`select id, thread_id, instructions, deleted_at from automations order by id`,
      ).toEqual([
        { id: 1, thread_id: 1, instructions: "Kept.", deleted_at: null },
        { id: 2, thread_id: 1, instructions: "Deleted.", deleted_at: 5 },
      ]);
      expect(yield* sql`select automation_id from automation_runs`).toEqual([{ automation_id: 1 }]);
      yield* Effect.flip(sql`delete from automations`);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(Files)),
);
