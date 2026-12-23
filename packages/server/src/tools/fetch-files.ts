import { Duration, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Content, type MissingFile, type StoredFile } from "@lumkin/api/content.ts";
import { isOperator } from "#control/members.ts";
import { Environment } from "#environment/environment.ts";
import { FileSources, largeFile } from "#files/sources.ts";
import { FileStore } from "#files/store.ts";
import { MaxUploadBytes, upload } from "#files/uploads.ts";
import { workspacePath } from "#thread/attachments.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { withWords } from "#thread/recordings.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

const transcribingLasts = Duration.minutes(5);

const Row = Schema.Struct({ seq: Schema.Int, content: Schema.fromJsonString(Content) });

type Part = (typeof Content.Type)[number];

type Fetched = {
  readonly ok: boolean;
  readonly needsSetup?: boolean;
  readonly parts: ReadonlyArray<Part>;
};

const said = (text: string): Part => ({ type: "text", text });

const failed = (words: string): Fetched => ({ ok: false, parts: [said(words)] });

const megabytes = (bytes: number) => `${Math.floor(bytes / 1024 ** 2)} MB`;

const copyToWorkspace = Effect.fn("files.copyToWorkspace")(function* (
  file: typeof StoredFile.Type,
) {
  const environment = yield* Environment;
  const store = yield* FileStore;
  const path = workspacePath(file);

  return yield* environment.writeFile(path, store.get(file.hash)).pipe(
    Effect.as([said(`It's at ${path}.`)]),
    Effect.catchTag("FileError", (error) =>
      Effect.as(
        Effect.logWarning("Couldn't copy a fetched file to the workspace", {
          hash: file.hash,
          error,
        }),
        [],
      ),
    ),
  );
});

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
  limitsItself: true,
  run: ({ from_messages }, { threadId }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sources = yield* FileSources;
      const store = yield* FileStore;
      const largest = yield* MaxUploadBytes;
      const operator = yield* Effect.orDie(isOperator);
      const hasWorkspace = Effect.map(Effect.orDie(kindOf(threadId)), (kind) => !inGroup(kind));
      const rows = yield* sql`
        select seq, json_extract(data, '$.content') as content from events
        where thread_id = ${threadId} and type = 'input' and seq in ${sql.in(from_messages)}
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))), Effect.orDie);
      const contents = new Map(rows.map(({ seq, content }) => [seq, content]));

      const fetched = Effect.fnUntraced(function* (file: typeof MissingFile.Type) {
        const source = sources.get(file.origin.source);
        const name = file.name === undefined ? "the file" : `"${file.name}"`;

        if (source === undefined) {
          return failed(
            `Couldn't get ${name}: Lumkin can't fetch files from ${file.origin.source}.`,
          );
        }
        const tooLarge = `Couldn't get ${name}: Lumkin takes files up to ${megabytes(largest)}.`;
        const size = file.size ?? 0;

        if (size > largest) {
          return failed(tooLarge);
        }
        if (
          size > largeFile &&
          !(yield* store.hasRoomFor((yield* hasWorkspace) ? 2 * size : size))
        ) {
          return failed(
            `Couldn't get ${name}: there isn't enough room on the server's disk for ${megabytes(size)}.`,
          );
        }

        return yield* upload(source.fetch(file.origin.ref, file.size), file.mediaType).pipe(
          Effect.flatMap((stored) => {
            const part = {
              type: "file" as const,
              ...stored,
              ...(file.name === undefined ? {} : { name: file.name }),
              ...(file.seconds === undefined ? {} : { seconds: file.seconds }),
              ...(file.dimensions === undefined ? {} : { dimensions: file.dimensions }),
              ...(file.recorded === undefined ? {} : { recorded: file.recorded }),
              origin: file.origin,
            };

            return Effect.all([
              withWords(part).pipe(
                Effect.timeoutOrElse({
                  duration: transcribingLasts,
                  orElse: () => Effect.succeed(part),
                }),
              ),
              Effect.when(
                copyToWorkspace(part),
                stored.size > largeFile ? hasWorkspace : Effect.succeed(false),
              ),
            ]);
          }),
          Effect.map(([part, where]): Fetched => ({
            ok: true,
            parts: [part, ...Option.getOrElse(where, () => [])],
          })),
          Effect.catchTags({
            SourceGone: () =>
              Effect.succeed(
                failed(
                  `${source.name} can't give Lumkin ${name}. Ask the owner to send it another way.`,
                ),
              ),
            SourceNeedsSetup: ({ upTo }) =>
              Effect.succeed({
                ...failed(
                  `Couldn't get ${name}: ${source.name} only gives Lumkin files up to ${megabytes(upTo)}. ${
                    operator
                      ? "To ask the owner to set up bigger ones, fetch this message on its own."
                      : "Only the person who runs this Lumkin can set up bigger ones, once for everyone. Ask the owner to attach it on Lumkin's page instead."
                  }`,
                ),
                needsSetup: true,
              }),
            UploadTooLarge: () => Effect.succeed(failed(tooLarge)),
            FileError: () =>
              Effect.succeed(failed(`Couldn't get ${name}: it couldn't be saved on the server.`)),
          }),
          Effect.catch(() =>
            Effect.succeed(
              failed(`Couldn't get ${name}: ${source.name} didn't answer. Try again later.`),
            ),
          ),
        );
      });

      const results = yield* Effect.forEach(
        [...new Set(from_messages)],
        (id) =>
          Effect.gen(function* () {
            const content = contents.get(id);

            if (content === undefined) {
              return {
                failed: true,
                needsSetup: false,
                parts: [said(`Message ${id}: there's no such message in this thread.`)],
              };
            }
            const missing = content.flatMap((part) =>
              part.type === "file" && !("hash" in part) ? [part] : [],
            );

            if (missing.length === 0) {
              return {
                failed: false,
                needsSetup: false,
                parts: [said(`Message ${id}: nothing to fetch. Its files are already here.`)],
              };
            }
            const each = yield* Effect.forEach(missing, fetched);

            return {
              failed: each.every(({ ok }) => !ok),
              needsSetup: each.some(({ needsSetup }) => needsSetup === true),
              parts: [said(`Message ${id}:`), ...each.flatMap(({ parts }) => parts)],
            };
          }),
        { concurrency: 4 },
      );

      if (results.every(({ failed }) => failed)) {
        if (operator && results.some(({ needsSetup }) => needsSetup)) {
          return yield* new AskOwner({ asking: { kind: "large-files" } });
        }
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
