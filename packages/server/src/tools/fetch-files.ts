import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Content, type MissingFile } from "@lumkin/api/content.ts";
import { downloadTime, FileSources, SourceUnavailable } from "#files/sources.ts";
import { upload } from "#files/uploads.ts";
import { withWords } from "#thread/recordings.ts";
import { makeTool, ToolFailed } from "./tool.ts";

const Row = Schema.Struct({ seq: Schema.Int, content: Schema.fromJsonString(Content) });

type Part = (typeof Content.Type)[number];

const said = (text: string): Part => ({ type: "text", text });

export const fetchFiles = makeTool({
  name: "fetch_files",
  description:
    "Downloads the files that aren't downloaded yet in these messages from the owner, and gives them to you.",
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
      const sources = yield* FileSources;
      const rows = yield* sql`
        select seq, json_extract(data, '$.content') as content from events
        where thread_id = ${threadId} and type = 'input' and seq in ${sql.in(from_messages)}
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))), Effect.orDie);
      const contents = new Map(rows.map(({ seq, content }) => [seq, content]));

      const fetched = (file: typeof MissingFile.Type) => {
        const source = sources.get(file.origin.source);
        const name = file.name === undefined ? "the file" : `"${file.name}"`;

        if (source === undefined) {
          return Effect.succeed({
            ok: false,
            part: said(
              `Couldn't get ${name}: Lumkin can't fetch files from ${file.origin.source}.`,
            ),
          });
        }

        return source.fetch(file.origin.ref).pipe(
          Effect.flatMap((bytes) => upload(bytes, file.mediaType)),
          Effect.timeoutOrElse({
            duration: downloadTime,
            orElse: () => Effect.fail(new SourceUnavailable()),
          }),
          Effect.flatMap((stored) =>
            withWords({
              type: "file",
              ...stored,
              ...(file.name === undefined ? {} : { name: file.name }),
              ...(file.seconds === undefined ? {} : { seconds: file.seconds }),
              ...(file.dimensions === undefined ? {} : { dimensions: file.dimensions }),
              ...(file.recorded === undefined ? {} : { recorded: file.recorded }),
              origin: file.origin,
            }),
          ),
          Effect.map((part) => ({ ok: true, part })),
          Effect.catch((error) =>
            Effect.succeed({
              ok: false,
              part: said(
                error._tag === "SourceGone"
                  ? `${source.name} can't give Lumkin ${name}. Ask the owner to send it another way.`
                  : `Couldn't get ${name}: ${source.name} didn't answer. Try again later.`,
              ),
            }),
          ),
        );
      };

      const results = yield* Effect.forEach(
        [...new Set(from_messages)],
        (id) =>
          Effect.gen(function* () {
            const content = contents.get(id);

            if (content === undefined) {
              return {
                failed: true,
                parts: [said(`Message ${id}: there's no such message in this thread.`)],
              };
            }
            const missing = content.flatMap((part) =>
              part.type === "file" && !("hash" in part) ? [part] : [],
            );

            if (missing.length === 0) {
              return {
                failed: false,
                parts: [said(`Message ${id}: nothing to fetch. Its files are already here.`)],
              };
            }
            const each = yield* Effect.forEach(missing, fetched);

            return {
              failed: each.every(({ ok }) => !ok),
              parts: [said(`Message ${id}:`), ...each.map(({ part }) => part)],
            };
          }),
        { concurrency: 4 },
      );

      if (results.every(({ failed }) => failed)) {
        return yield* new ToolFailed({
          message: results
            .flatMap(({ parts }) =>
              parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
            )
            .join("\n"),
        });
      }
      return results.flatMap(({ parts }) => parts);
    }),
});
