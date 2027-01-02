import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { sentOnAnyChannel } from "#control/migrations/0005-sent-on-any-channel.ts";
import { relayedDevices } from "#control/migrations/0015-relayed-devices.ts";
import { migrations as controlMigrations } from "#control/migrations/index.ts";
import type { Control } from "#control/control.ts";
import { databaseIn } from "#database/open.ts";
import { arrivals } from "#database/migrations/0007-arrivals.ts";
import { separateNotes } from "#database/migrations/0035-separate-notes.ts";
import { cardsShowNotes } from "#database/migrations/0036-cards-show-notes.ts";
import { scriptsSayIfTheyPost } from "#database/migrations/0038-scripts-say-if-they-post.ts";
import { looks } from "#database/migrations/0008-looks.ts";
import { eventVisibility } from "#database/migrations/0009-event-visibility.ts";
import { groupNames } from "#database/migrations/0011-group-names.ts";
import { messagePlaces } from "#database/migrations/0014-message-places.ts";
import { cardsDrawnAgain } from "#database/migrations/0023-cards-drawn-again.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";
import { pinned } from "#database/released.ts";
import releasedMigrations from "#database/released-migrations.json" with { type: "json" };
import type { Member } from "#member/member.ts";
import { migrations as nookMigrations } from "#nooks/migrations/index.ts";
import { migrations as sentMigrations } from "#whatsapp/sent.ts";
import whatsNew from "../../../../whats-new.json" with { type: "json" };
import { someoneIn } from "./new-database.ts";

const inNewDatabase = (migrations: ReadonlyArray<Migration<Control | Member>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    return databaseIn(directory, "lumkin.db", migrations).pipe(Layer.provide(someoneIn(directory)));
  }).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const find = <A>(Result: Schema.Codec<A, unknown>, query: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result,
      execute: () => sql.unsafe(query),
    })(undefined);
  });

const schema = find(
  Schema.Struct({ sql: Schema.String }),
  `select sql from sqlite_schema where sql is not null and name not like 'sqlite_%' order by rowid`,
);

const Problem = Schema.Struct({ problem: Schema.String });

const problems = Effect.gen(function* () {
  const found = yield* find(
    Problem,
    `
      with tables as (
        select name, strict from pragma_table_list
        where schema = 'main' and type = 'table' and name not like 'sqlite_%'
          and name <> 'migrations'
      )
      select name || ' is not strict' as problem from tables where not strict
      union all
      select tables.name || ' deletes rows along with ' || fk."table"
      from tables, pragma_foreign_key_list(tables.name) as fk where fk.on_delete = 'CASCADE'
      union all
      select tables.name || '.' || fk."from" || ' has no index'
      from tables, pragma_foreign_key_list(tables.name) as fk
      where fk.seq = 0
      and not exists (
        select 1 from pragma_index_list(tables.name) as list, pragma_index_info(list.name) as part
        where part.seqno = 0 and part.name = fk."from"
      )
      and not exists (
        select 1 from pragma_table_info(tables.name) as column
        where column.pk = 1 and column.name = fk."from"
      )
      union all
      select tables.name || '.' || column.name || ' is an id, so it can''t be a number'
      from tables, pragma_table_info(tables.name) as column
      where column.type <> 'TEXT' and (column.name = 'id' or column.name like '%\\_id' escape '\\')
      union all
      select tables.name || '.' || column.name || ' keeps the order, so it''s called seq'
      from tables, pragma_table_info(tables.name) as column
      where column.type = 'INTEGER' and column.pk = 1 and column.name not in ('id', 'seq')
    `,
  );
  const clocks = (yield* schema).filter(({ sql }) =>
    /\bcurrent_(timestamp|date|time)\b|'now'|\b(unixepoch|datetime|date|time|julianday)\s*\(\s*\)/i.test(
      sql,
    ),
  );

  return [
    ...found.map(({ problem }) => problem),
    ...clocks.map(({ sql }) => `uses SQL's clock: ${sql}`),
  ];
});

const hasOneStatement = (database: DatabaseSync, statement: string) => {
  const prepared = database.prepare(statement).sourceSQL;
  database.exec(statement);

  return prepared.trim() === statement.trim();
};

it("pins the migrations of the newest release", () => {
  expect(releasedMigrations.version).toBe(whatsNew.version);
});

it.each([
  ["lumkin.db", migrations],
  ["control.db", controlMigrations],
  ["nook.db", nookMigrations],
  ["sent.db", sentMigrations],
] as const)("still has every migration of %s as it was released", (name, migrations) => {
  const released = Object.entries(releasedMigrations.databases[name]);

  expect(pinned(migrations).slice(0, released.length)).toEqual(released);
});

describe.each([
  {
    name: "lumkin.db",
    migrations,
    file: "../../src/database/schema.sql",
  },
  {
    name: "control.db",
    migrations: controlMigrations,
    file: "../../src/control/schema.sql",
  },
  {
    name: "nook.db",
    migrations: nookMigrations,
    file: "../../src/nooks/schema.sql",
  },
])("$name", ({ migrations, file }) => {
  it.live("follows the schema rules", () =>
    Effect.gen(function* () {
      expect(yield* problems).toEqual([]);
    }).pipe(Effect.provide(inNewDatabase(migrations))),
  );

  it.live("matches schema.sql", ({ expect }) =>
    Effect.gen(function* () {
      const statements = (yield* schema).map(({ sql }) => `${sql.trim()};\n`);

      yield* Effect.promise(() => expect(statements.join("\n")).toMatchFileSnapshot(file));
    }).pipe(Effect.provide(inNewDatabase(migrations))),
  );

  it("has one statement in each migration string", () => {
    const database = new DatabaseSync(":memory:");
    database.exec("create table migrations (applied_at integer not null) strict");
    database.exec("insert into migrations (applied_at) values (0)");
    const statements = migrations.flatMap((migration) => migration.statements);

    expect(statements.filter((statement) => !hasOneStatement(database, statement))).toEqual([]);
  });
});

it("recognises more than one statement", () => {
  const database = new DatabaseSync(":memory:");

  expect(hasOneStatement(database, "create table a (x integer) strict;")).toBe(true);
  expect(
    hasOneStatement(database, "create trigger t after insert on a begin delete from a; end"),
  ).toBe(true);
  expect(hasOneStatement(database, "drop table a; create table b (x integer)")).toBe(false);
});

it.live("recognises each broken schema rule", () =>
  Effect.gen(function* () {
    expect(yield* problems).toEqual([
      "loose is not strict",
      "child deletes rows along with parent",
      "child.parent_id has no index",
      "parent.id is an id, so it can't be a number",
      "counted.place keeps the order, so it's called seq",
      expect.stringContaining("uses SQL's clock: CREATE TABLE timed"),
    ]);
  }).pipe(
    Effect.provide(
      inNewDatabase([
        {
          name: "0001_broken",
          statements: [
            "create table loose (x integer)",
            "create table parent (id integer primary key) strict",
            "create table child (parent_id text references parent (id) on delete cascade) strict",
            "create table timed (at text not null default current_timestamp) strict",
            "create table fine (parent_id text primary key references parent (id)) strict",
            "create table counted (place integer primary key) strict",
          ],
        },
      ]),
    ),
  ),
);

it.live(
  "turns what went through new email and calendar changes into the looks, deleted or not",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const [main] = yield* sql<{ readonly id: string }>`select id from threads where main = 1`;

      for (const deleted of [null, 1]) {
        yield* sql`insert into automations ${sql.insert({
          id: randomUUID(),
          thread_id: main?.id ?? "",
          name: "What's new",
          instructions: "Go through it.",
          trigger: '{"kind":"arrivals"}',
          deleted_at: deleted,
          created_at: 0,
          changed_at: 0,
        })}`;
      }
      for (const statement of looks.statements) {
        yield* sql.unsafe(statement);
      }

      expect(yield* sql`select distinct trigger from automations`).toEqual([
        { trigger: '{"kind":"looks"}' },
      ]);
      yield* Effect.flip(sql`update automations set name = 'Mine' where deleted_at is not null`);
    }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(arrivals) + 1)))),
);

it.live("keeps what was sent about sign-ins and releases, as sent on Telegram", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`insert into members ${sql.insert({ id: "ana", name: "Ana", created_at: 0 })}`;
    for (const [id, chat, message] of [
      ["asked", "7", "20"],
      ["waiting", null, null],
    ] as const) {
      yield* sql`insert into new_sign_ins ${sql.insert({
        session_id: id,
        member_id: "ana",
        device: "{}",
        telegram_chat_id: chat,
        telegram_message_id: message,
        created_at: 0,
      })}`;
    }
    const told = { version: "0.30.0", messageId: "21", text: "New", card: "{}", at: 5 };

    yield* sql`insert into settings ${sql.insert({
      key: "release.told",
      value: JSON.stringify({ ...told, chatId: "7" }),
      changed_at: 0,
    })}`;
    for (const statement of sentOnAnyChannel.statements) {
      yield* sql.unsafe(statement);
    }

    expect(
      yield* sql`select session_id, provider, external_id, external_message_id from new_sign_ins`,
    ).toEqual([
      { session_id: "asked", provider: "telegram", external_id: "7", external_message_id: "20" },
      { session_id: "waiting", provider: null, external_id: null, external_message_id: null },
    ]);
    const [kept] = yield* sql<{ readonly value: string }>`select value from settings`;
    expect(JSON.parse(kept?.value ?? "")).toEqual({
      ...told,
      provider: "telegram",
      externalId: "7",
    });
  }).pipe(
    Effect.provide(
      inNewDatabase(controlMigrations.slice(0, controlMigrations.indexOf(sentOnAnyChannel))),
    ),
  ),
);

it.live("keeps the phones that already get notifications", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const phone = {
      session_id: "phone",
      token: "a",
      app: "io.github.lumkin.test",
      team: "TEAM123456",
      sandbox: 0,
      key: "key",
      created_at: 5,
    };

    yield* sql`insert into push_devices ${sql.insert(phone)}`;
    for (const statement of relayedDevices.statements) {
      yield* sql.unsafe(statement);
    }

    expect(yield* sql`select * from push_devices`).toEqual([
      { ...phone, address: null, missed_at: null },
    ]);
    yield* sql`insert into push_devices ${sql.insert({
      session_id: "relayed",
      address: "b",
      key: "other",
      created_at: 5,
    })}`;
    for (const broken of [{ address: "c", token: "c" }, { token: "d" }, {}]) {
      yield* Effect.flip(
        sql`insert into push_devices ${sql.insert({
          session_id: "broken",
          key: "broken",
          created_at: 5,
          ...broken,
        })}`,
      );
    }
  }).pipe(
    Effect.provide(
      inNewDatabase(controlMigrations.slice(0, controlMigrations.indexOf(relayedDevices))),
    ),
  ),
);

it.live("has cards drawn again, and leaves everything else that was sent as it is", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [main] = yield* sql<{ readonly id: string }>`select id from threads limit 1`;
    const threadId = main?.id ?? "";

    yield* sql`insert into external_threads ${sql.insert({
      id: "linked",
      provider: "telegram",
      external_id: "7",
      audience: "private",
      thread_id: threadId,
      workspace_id: null,
      created_at: 0,
    })}`;
    for (const [id, type] of [
      ["card", "tool-started"],
      ["letter", "tool-finished"],
    ] as const) {
      yield* sql`insert into events ${sql.insert({
        id,
        thread_id: threadId,
        type,
        data: "{}",
        created_at: 0,
      })}`;
      yield* sql`insert into external_messages ${sql.insert({
        external_thread_id: "linked",
        external_id: id,
        direction: "out",
        event_id: id,
        part: 0,
        payload: "{}",
        created_at: 0,
      })}`;
    }
    for (const statement of cardsDrawnAgain.statements) {
      yield* sql.unsafe(statement);
    }

    expect(yield* sql`select external_id, payload from external_messages order by seq`).toEqual([
      { external_id: "card", payload: null },
      { external_id: "letter", payload: "{}" },
    ]);
  }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(cardsDrawnAgain))))),
);

it.live("keeps private events private, and copies every calendar again for the public ones", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`insert into calendars ${sql.insert({
      id: "calendar",
      name: "ana@example.com",
      provider: "google",
      account: "ana@example.com",
      external_id: "ana@example.com",
      sync_token: "bookmark",
      synced_at: 5,
      created_at: 0,
    })}`;
    for (const isPrivate of [0, 1]) {
      yield* sql`insert into calendar_events ${sql.insert({
        id: `event ${isPrivate}`,
        calendar_id: "calendar",
        uid: `event ${isPrivate}`,
        title: "Dentist",
        starts: "2026-12-25",
        ends: "2026-12-26",
        private: isPrivate,
        created_at: 0,
        changed_at: 0,
      })}`;
    }
    for (const statement of eventVisibility.statements) {
      yield* sql.unsafe(statement);
    }

    expect(yield* sql`select id, visibility from calendar_events order by id`).toEqual([
      { id: "event 0", visibility: "default" },
      { id: "event 1", visibility: "private" },
    ]);
    expect(
      yield* sql`select sync_token, synced_at from calendars where provider = 'google'`,
    ).toEqual([{ sync_token: null, synced_at: 5 }]);
  }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(looks) + 1)))),
);

it.live("keeps the name each group had last", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    for (const [id, audience] of [
      ["family", "shared"],
      ["quiet", "shared"],
      ["own", "private"],
    ]) {
      yield* sql`insert into threads (id, created_at) values (${id}, 0)`;
      yield* sql`insert into external_threads ${sql.insert({
        id,
        provider: "telegram",
        external_id: id,
        audience,
        thread_id: id,
        workspace_id: audience === "shared" ? id : null,
        created_at: 0,
      })}`;
    }
    for (const title of ["Old", "The Lims"]) {
      yield* sql`insert into external_messages ${sql.insert({
        external_thread_id: "family",
        external_id: title,
        direction: "in",
        payload: JSON.stringify({ chat: { title } }),
        created_at: 0,
      })}`;
    }
    for (const statement of groupNames.statements) {
      yield* sql.unsafe(statement);
    }

    expect(yield* sql`select id, name from external_threads order by id`).toEqual([
      { id: "family", name: "The Lims" },
      { id: "own", name: null },
      { id: "quiet", name: null },
    ]);
  }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(groupNames))))),
);

it.live("still sends what was waiting to be said, where it was set up", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [main] = yield* sql<{ readonly id: string }>`select id from threads where main = 1`;

    yield* sql`insert into automations ${sql.insert({
      id: "bins",
      thread_id: main?.id ?? "",
      message: "Bins go out today.",
      trigger: '{"kind":"time","start":1}',
      created_at: 0,
      changed_at: 0,
    })}`;
    yield* sql`insert into automation_runs ${sql.insert({
      id: "run",
      automation_id: "bins",
      due_at: 1,
      created_at: 1,
    })}`;
    yield* sql`insert into automation_messages ${sql.insert({
      run_id: "run",
      tool_call_id: "",
      text: "Bins go out today.",
      created_at: 1,
    })}`;
    yield* sql`insert into automation_failures (run_id, created_at) values ('run', 1)`;
    for (const statement of messagePlaces.statements) {
      yield* sql.unsafe(statement);
    }

    for (const table of ["automation_messages", "automation_failures"]) {
      expect(yield* sql.unsafe(`select thread_id as id from ${table}`)).toEqual([main]);
    }
  }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(messagePlaces))))),
);

it.live("keeps what took over from each note when several can", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const id of ["old", "new", "other"]) {
      yield* sql`insert into notes values (${id}, 'A note.', null, null, 'reply', 1)`;
    }
    yield* sql`insert into note_replacements values ('old', 'new', 'changed')`;

    for (const one of separateNotes.statements) {
      yield* sql.unsafe(one);
    }
    yield* sql`insert into note_replacements values ('old', 'other', 'joined')`;
    expect(yield* sql`select * from note_replacements order by by_note_id`).toEqual([
      { note_id: "old", by_note_id: "new", why: "changed" },
      { note_id: "old", by_note_id: "other", why: "joined" },
    ]);
  }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(separateNotes))))),
);

it.live("keeps Allow meaning only the words on cards shown before they showed the note", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [main] = yield* sql<{ readonly id: string }>`select id from threads where main = 1`;
    const kept = { kind: "note", text: "Leo is 3 and allergic to nuts." };

    for (const [id, state, answer, record] of [
      ["waiting", "waiting", null, kept],
      ["asked", "asked", null, kept],
      ["always", "done", "record", kept],
      ["event", "asked", null, { kind: "event" }],
    ] as const) {
      yield* sql`insert into held_actions ${sql.insert({
        id,
        thread_id: main?.id ?? "",
        tool_call_id: id,
        action: JSON.stringify({ kind: "share", words: "Leo is 3.", record }),
        state,
        answer,
        created_at: 0,
        changed_at: 0,
      })}`;
    }
    for (const statement of cardsShowNotes.statements) {
      yield* sql.unsafe(statement);
    }

    expect(
      yield* sql`select id, state, action ->> '$.words' as words,
        action ->> '$.record.kind' as record from held_actions order by rowid`,
    ).toEqual([
      { id: "waiting", state: "waiting", words: "Leo is 3.", record: null },
      { id: "asked", state: "waiting", words: "Leo is 3.", record: null },
      { id: "always", state: "done", words: "Leo is 3.", record: "note" },
      { id: "event", state: "asked", words: "Leo is 3.", record: "event" },
    ]);
  }).pipe(Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(cardsShowNotes))))),
);

it.live("keeps the scripts there are, and takes no more that don't say if they post", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [thread] = yield* sql<{ readonly id: string }>`select id from threads where main = 1`;
    const add = (id: string, command: string | null, postsOutput: number | null) =>
      sql`insert into automations ${sql.insert({
        id,
        thread_id: thread?.id ?? "",
        name: "Report",
        instructions: "Weekly numbers.",
        trigger: "{}",
        command,
        posts_output: postsOutput,
        created_at: 0,
        changed_at: 0,
      })}`;

    yield* add("script", "report", 1);
    yield* add("quiet", "report", 0);
    yield* add("automation", null, null);
    for (const statement of scriptsSayIfTheyPost.statements) {
      yield* sql.unsafe(statement);
    }

    yield* Effect.flip(add("unsaid", "report", null));
    yield* Effect.flip(add("no-script", null, 1));
    yield* add("another", "report", 1);
    expect(yield* sql`select id from automations order by rowid`).toEqual([
      { id: "script" },
      { id: "quiet" },
      { id: "automation" },
      { id: "another" },
    ]);
  }).pipe(
    Effect.provide(inNewDatabase(migrations.slice(0, migrations.indexOf(scriptsSayIfTheyPost)))),
  ),
);
