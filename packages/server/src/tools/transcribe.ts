import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { canTranscribe, Content } from "@lumkin/api/content.ts";
import { transcribed } from "#prompt/files.ts";
import { transcriptOf } from "#thread/recordings.ts";
import { isDeleted } from "#thread/states.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const Row = Schema.Struct({ seq: Schema.Int, content: Schema.fromJsonString(Content) });
const Fetched = Schema.Struct({ content: Schema.fromJsonString(Content) });

const sameOrigin = Schema.toEquivalence(Schema.Json);

export const transcribe = makeTool({
  name: "thread__transcribe",
  description:
    "Turns the audio in these messages into text. You can't hear audio, so use it when you need what's said in an audio file or a video, or to try a recorded message again. It gives you words only, so it's no use for music without any.",
  parameters: Schema.Struct({
    from_messages: Schema.NonEmptyArray(Schema.Int).annotate({
      description: "The ids in the messages' <message> tags.",
    }),
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ from_messages }, { threadId }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`
        select seq, json_extract(data, '$.content') as content from events
        where thread_id = ${threadId} and type = 'input' and seq in ${sql.in(from_messages)}
          and not ${sql.literal(isDeleted("events"))}
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))), Effect.orDie);
      const contents = new Map(rows.map(({ seq, content }) => [seq, content]));
      const downloadedLater = sql`
        select json_extract(data, '$.content') as content from events
        where thread_id = ${threadId} and type = 'tool-finished'
          and instr(json_extract(data, '$.content'), '"hash"') > 0
      `.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Fetched))),
        Effect.orDie,
        Effect.map((rows) =>
          rows.flatMap(({ content }) =>
            content.flatMap((part) => (part.type === "file" && "hash" in part ? [part] : [])),
          ),
        ),
      );

      const wordsOf = Effect.fnUntraced(function* (part: Content[number]) {
        if (part.type !== "file" || !canTranscribe(part.mediaType)) {
          return [];
        }
        const stored =
          "hash" in part
            ? part
            : (yield* downloadedLater).find(
                ({ origin }) =>
                  origin?.source === part.origin.source && sameOrigin(origin.ref, part.origin.ref),
              );

        if (stored === undefined) {
          return [{ ok: false, words: "It isn't downloaded yet. Use thread__fetch_files first." }];
        }
        const transcript =
          stored.transcript !== undefined && "text" in stored.transcript
            ? stored.transcript
            : yield* transcriptOf(stored);

        return [{ ok: "text" in transcript, words: transcribed(stored, transcript, false) }];
      });

      const results = yield* Effect.forEach(
        [...new Set(from_messages)],
        (id) =>
          Effect.gen(function* () {
            const content = contents.get(id);

            if (content === undefined) {
              return { ok: false, words: `Message ${id}: there's no such message in this thread.` };
            }
            const each = (yield* Effect.forEach(content, wordsOf)).flat();

            return each.length === 0
              ? { ok: false, words: `Message ${id}: there's no audio or video in it.` }
              : {
                  ok: each.some(({ ok }) => ok),
                  words: [`Message ${id}:`, ...each.map(({ words }) => words)].join("\n"),
                };
          }),
        { concurrency: 4 },
      );
      const words = results.map(({ words }) => words).join("\n\n");

      return results.some(({ ok }) => ok) ? text(words) : yield* new ToolFailed({ message: words });
    }),
});
