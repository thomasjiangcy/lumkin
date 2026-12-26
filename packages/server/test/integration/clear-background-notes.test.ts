import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { SqlClient } from "effect/sql";

import { databaseIn } from "#database/open.ts";
import { migrations } from "#database/migrations/index.ts";
import { quietThread } from "#notes/background.ts";

const asked = "00000000-0000-4000-8000-00000000000a";
const written = "00000000-0000-4000-8000-00000000000b";
const newer = "00000000-0000-4000-8000-00000000000c";

const saveNotes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [thread] = yield* sql<{ readonly id: string }>`select id from threads where main = 1`;
  const threadId = thread?.id ?? "";

  yield* sql`insert into events (id, thread_id, type, data, created_at)
    values ('said', ${threadId}, 'input', '{}', 0)`;
  yield* sql`insert into events (id, thread_id, type, data, created_at)
    values ('done', ${threadId}, 'turn-finished', '{}', 0)`;

  for (const [id, writer] of [
    [asked, "reply"],
    [written, "background"],
    [newer, "background"],
  ] as const) {
    yield* sql`insert into notes ${sql.insert({ id, text: writer, writer, created_at: 0 })}`;
    yield* sql`insert into note_messages ${sql.insert({ note_id: id, event_id: "said" })}`;
    yield* sql`insert into note_access ${sql.insert({ note_id: id, group_id: "g", created_at: 0 })}`;
    yield* sql`insert into pinned_notes ${sql.insert({ note_id: id, created_at: 0 })}`;
    yield* sql`insert into note_words ${sql.insert({ note_id: id, text: writer })}`;
    yield* sql`insert into note_vectors
      ${sql.insert({ note_id: id, model: "m", vector: new Uint8Array(1) })}`;
  }
  yield* sql`insert into note_replacements
    ${sql.insert({ note_id: written, by_note_id: newer, why: "changed" })}`;
  yield* sql`insert into noted_threads ${sql.insert({ thread_id: threadId, up_to: 2 })}`;

  expect(yield* quietThread()).toBeUndefined();

  return threadId;
});

it.live("clears the notes written in the background, so they're written again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const open = (upTo?: string) =>
      databaseIn(
        directory,
        "lumkin.db",
        upTo === undefined
          ? migrations
          : migrations.slice(0, migrations.findIndex(({ name }) => name === upTo) + 1),
      );

    const threadId = yield* saveNotes.pipe(Effect.provide(open("0004_notes")));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* sql`select id from notes`).toEqual([{ id: asked }]);
      expect(yield* sql`select * from note_replacements`).toEqual([]);

      for (const table of [
        "note_messages",
        "note_access",
        "pinned_notes",
        "note_words",
        "note_vectors",
      ]) {
        expect(yield* sql`select note_id from ${sql(table)}`).toEqual([{ note_id: asked }]);
      }
      expect(yield* quietThread()).toBe(threadId);
      expect(yield* Effect.flip(sql`delete from notes`)).toBeDefined();
    }).pipe(Effect.provide(open()));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
