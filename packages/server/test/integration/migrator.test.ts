import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { databaseIn } from "#database/open.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";

const Files = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const open = (directory: string, migrations: ReadonlyArray<Migration>) =>
  databaseIn(directory, "lumkin.db", migrations);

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

const numberedRows = [
  "insert into people (id, name, created_at) values (7, 'Ana', 0)",
  "insert into identities (person_id, provider, external_id, created_at) values (7, 'telegram', '9', 0)",
  `insert into events (id, thread_id, type, data, created_at) values
    (3, 1, 'input', '{"queueId":4,"authorId":7,"content":[{"type":"text","text":"Hi."}]}', 0),
    (5, 1, 'model-responded', '{"content":[{"type":"text","text":"Hello."}]}', 0)`,
  "insert into threads (id, parent_event_id, read_up_to, created_at) values (4, 5, 5, 0), (6, null, null, 0)",
  "insert into message_text (event_id, thread_id, author_id, sent_at, text) values (3, 1, 7, 0, 'Hi.')",
  "insert into machines values (3, 'optiplex', randomblob(32), 'linux', 'Debian 13', 'x64', '0.0.1', 0, null, 0)",
  `insert into asks (thread_id, tool_call_id, kind, detail, created_at) values
    (1, 'remove', 'disconnect', '{"from":{"kind":"machine","id":3,"name":"optiplex"}}', 0)`,
  "insert into calendars (id, name, created_at) values (5, 'Family', 0)",
  "insert into calendar_access values (4, 5, 'edit', 1, 0)",
  `insert into calendar_events
    (id, calendar_id, uid, series_id, original_start, title, starts, ends, time_zone, added_by, created_at, changed_at)
    values
    (11, 5, 'u', null, null, 'Dentist', '2026-12-25T15:00', '2026-12-25T16:00', 'UTC', null, 0, 0),
    (12, 5, 'u', 11, '2027-01-01T15:00', 'Moved', '2027-01-02T15:00', '2027-01-02T16:00', 'UTC', 7, 0, 0)`,
  `insert into automations (id, thread_id, message, trigger, created_at, changed_at)
    values (2, 1, 'Bins.', '{"kind":"event","minutes":5,"events":[11]}', 0, 0)`,
  `insert into automation_runs (id, automation_id, thread_id, due_at, cause, created_at)
    values (13, 2, 6, 0, 'event:11:2026-12-25T15:00', 0)`,
  `insert into events (id, thread_id, type, data, created_at) values
    (8, 1, 'sent', '{"automationId":2,"name":"Bins","runThreadId":6,"content":[]}', 0)`,
  "insert into automation_messages (run_id, tool_call_id, text, event_id, created_at) values (13, 'c', 'Bins.', 8, 0)",
  `insert into queue (id, thread_id, data, created_at) values (9, 1, '{"authorId":1,"automationId":2}', 0)`,
  "insert into idempotency_keys values ('key', 1, 4, 0)",
  "insert into external_threads (id, provider, external_id, audience, thread_id, created_at) values (2, 'telegram', '42', 'private', 4, 0)",
  `insert into external_messages
    (external_thread_id, external_id, direction, queue_id, payload, event_id, part, created_at) values
    (2, '1', 'in', 4, '{}', null, null, 0), (2, '2', 'out', null, null, 5, 0, 0)`,
];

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
        yield* sql`select id, thread_id, name, deleted_at from automations order by rowid`,
      ).toEqual([
        { id: 1, thread_id: 1, name: "Kept.", deleted_at: null },
        { id: 2, thread_id: 1, name: "Deleted.", deleted_at: 5 },
      ]);
      expect(yield* sql`select automation_id from automation_runs`).toEqual([{ automation_id: 1 }]);
      yield* Effect.flip(sql`delete from automations`);
    }).pipe(Effect.provide(open(directory, migrations.slice(0, 6))));
  }).pipe(Effect.provide(Files)),
);

it.live("gives what was numbered ids of its own, with everything still pointing where it did", () =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory;

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      for (const statement of numberedRows) {
        yield* sql.unsafe(statement);
      }
    }).pipe(Effect.provide(open(directory, migrations.slice(0, 6))));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const one = (query: string) =>
        Effect.map(sql.unsafe<Record<string, unknown>>(query), ([row]) => row ?? {});
      const all = (query: string) =>
        Effect.map(sql.unsafe<Record<string, unknown>>(query), (rows) => rows);

      const main = yield* one("select id from threads where main = 1");
      const owner = yield* one("select id from people where owner = 1");
      const ana = yield* one("select id from people where owner is null");
      const machine = yield* one("select id from machines");
      const reminder = yield* one("select id from automations where message = 'Bins.'");
      const dentist = yield* one("select id from calendar_events where title = 'Dentist'");
      const run = yield* one("select id, thread_id, cause from automation_runs");
      const ids = [main, owner, ana, machine, reminder, dentist, run].map(({ id }) => id);

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every(Schema.is(Id))).toBe(true);

      const events = yield* all(
        "select seq, id, thread_id, type, json(data) as data from events order by seq",
      );
      const [asked, answered, sent] = events;
      const dataOf = (event: typeof asked) => JSON.parse(String(event?.data));

      expect(events.map(({ seq }) => seq)).toEqual([3, 5, 8]);
      expect(dataOf(asked)).toEqual({
        queueId: expect.any(String),
        authorId: ana.id,
        content: [{ type: "text", text: "Hi." }],
      });
      expect(dataOf(answered)).toEqual({ content: [{ type: "text", text: "Hello." }] });
      expect(dataOf(sent)).toEqual({
        automationId: reminder.id,
        name: "Bins",
        runThreadId: run.thread_id,
        content: [],
      });
      expect(yield* one("select thread_id from events where seq = 8")).toEqual({
        thread_id: main.id,
      });

      const waiting = yield* one("select seq, id, thread_id, data from queue");
      expect(waiting).toMatchObject({ seq: 9, thread_id: main.id });
      expect(dataOf(waiting)).toEqual({ authorId: owner.id, automationId: reminder.id });
      expect(yield* one("select queue_id from idempotency_keys")).toEqual({
        queue_id: dataOf(asked).queueId,
      });
      expect(yield* all("select queue_id, event_id from external_messages order by seq")).toEqual([
        { queue_id: dataOf(asked).queueId, event_id: null },
        { queue_id: null, event_id: answered?.id },
      ]);

      const thread = yield* one(
        "select parent_event_id, read_up_to from threads where read_up_to = 5",
      );
      expect(thread).toEqual({ parent_event_id: answered?.id, read_up_to: 5 });
      expect(yield* one("select person_id from identities")).toEqual({ person_id: ana.id });
      expect(yield* one("select event_id, seq, author_id from message_text")).toEqual({
        event_id: asked?.id,
        seq: 3,
        author_id: ana.id,
      });
      expect(
        yield* one("select json(detail) as detail from asks where kind = 'disconnect'"),
      ).toEqual({
        detail: JSON.stringify({ from: { kind: "machine", id: machine.id, name: "optiplex" } }),
      });

      const family = yield* one("select id from calendars where name = 'Family'");
      expect(yield* one("select calendar_id from calendar_access")).toEqual({
        calendar_id: family.id,
      });
      expect(
        yield* one("select series_id, added_by from calendar_events where series_id is not null"),
      ).toEqual({ series_id: dentist.id, added_by: ana.id });
      expect(yield* one("select json(trigger) as trigger from automations")).toEqual({
        trigger: JSON.stringify({ kind: "event", minutes: 5, events: [dentist.id] }),
      });
      expect(run.cause).toBe(`event:${String(dentist.id)}:2026-12-25T15:00`);
      expect(yield* one("select run_id, event_id from automation_messages")).toEqual({
        run_id: run.id,
        event_id: sent?.id,
      });
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(Files)),
);
