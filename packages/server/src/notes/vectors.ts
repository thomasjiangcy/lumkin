import { Effect, Layer, Schedule, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Embedding } from "#embedding/embedding.ts";
import { modelName } from "#embedding/model.ts";

const atOnce = 20;

const Waiting = Schema.Struct({ noteId: Schema.String, text: Schema.String });

export const embedNotes = Effect.fn("notes.embed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { embed } = yield* Embedding;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Waiting,
    execute: () => sql`
      select note_id as noteId, text from note_words
      where note_id not in (select note_id from note_vectors where model = ${modelName})
      limit ${atOnce}
    `,
  });

  for (;;) {
    const waiting = yield* find(undefined);

    if (waiting.length === 0) {
      return;
    }
    const vectors = yield* embed(waiting.map(({ text }) => text));

    yield* sql.withTransaction(
      Effect.forEach(
        waiting,
        ({ noteId }, index) => {
          const vector = vectors[index] ?? new Float32Array();

          return sql`
            insert into note_vectors ${sql.insert({
              note_id: noteId,
              model: modelName,
              vector: new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength),
            })}
            on conflict (note_id) do update set model = excluded.model, vector = excluded.vector
          `;
        },
        { discard: true },
      ),
    );
  }
});

const wantIfNoted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { embed } = yield* Embedding;
  const [note] = yield* sql`select 1 from notes limit 1`;

  if (note !== undefined) {
    yield* embed([]);
  }
});

export const NoteVectors = Layer.effectDiscard(
  embedNotes().pipe(
    Effect.catchTag("NotEmbedded", () => Effect.void),
    Effect.tapError((error) => Effect.logWarning("Couldn't embed the notes", error)),
    Effect.ignore,
    Effect.withTracerEnabled(false),
    Effect.repeat(Schedule.spaced("1 minute")),
    (embedding) => Effect.andThen(Effect.ignore(wantIfNoted), embedding),
    Effect.forkScoped,
  ),
);
