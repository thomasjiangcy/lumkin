import { Effect, Option, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";

import { filesPerMessage } from "@lumkin/api";
import { StoredFile } from "@lumkin/api/content.ts";
import { Environment } from "#environment/environment.ts";
import { mediaTypeNamed, mediaTypeOf } from "#files/media-type.ts";
import { FileStore } from "#files/store.ts";
import { upload } from "#files/uploads.ts";
import { workspacePath } from "#files/workspace-path.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const Sent = Schema.Struct({ file: Schema.fromJsonString(StoredFile) });

const nameIn = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

const whyNot = (path: string, { reason, message }: { reason: string; message: string }) => {
  switch (reason) {
    case "NotFound":
      return `${path} doesn't exist.`;
    case "NoRoom":
      return `There isn't enough room to keep a copy of ${path}.`;
    case "Unavailable":
      return "The place files are kept in can't be reached right now. Try again later.";
    default:
      return message;
  }
};

const sentBefore = Effect.fnUntraced(function* (threadId: string, path: string) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* FileStore;
  const rows = yield* sql`
    select file.value as file from events, json_each(events.data, '$.sent') as file
    where events.thread_id = ${threadId} and events.type = 'tool-finished'
    order by events.seq desc
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Sent))), Effect.orDie);
  const file = rows.map(({ file }) => file).find((file) => workspacePath(file) === path);

  return file !== undefined && Option.isSome(yield* store.has(file.hash))
    ? Option.some(file)
    : Option.none();
});

const kept = Effect.fnUntraced(function* (threadId: string, path: string) {
  const { readFile } = yield* Environment;
  const name = nameIn(path);

  return yield* Stream.runHead(readFile(path)).pipe(
    Effect.map((head) =>
      Option.getOrElse(Option.flatMap(head, mediaTypeOf), () => mediaTypeNamed(name)),
    ),
    Effect.flatMap((mediaType) => upload(readFile(path), mediaType)),
    Effect.map((stored) => ({ type: "file" as const, ...stored, name })),
    Effect.catchTags({
      FileError: (error) =>
        error.reason === "NotFound"
          ? sentBefore(threadId, path).pipe(
              Effect.flatMap(Effect.fromOption),
              Effect.catchTags({
                NoSuchElementError: () => Effect.fail(whyNot(path, error)),
                FileError: (unreachable) => Effect.fail(whyNot(path, unreachable)),
              }),
            )
          : Effect.fail(whyNot(path, error)),
      UploadTooLarge: ({ maxBytes }) =>
        Effect.fail(
          `${path} is over ${Math.floor(maxBytes / 1024 ** 2)} MB, the most you can send.`,
        ),
      SqlError: Effect.die,
      SchemaError: Effect.die,
    }),
    Effect.mapError((why) => new ToolFailed({ message: `Nothing was sent. ${why}` })),
  );
});

export const sendFiles = makeTool({
  name: "thread__send_files",
  description:
    "Sends files to the people in this chat. It's the only way they can get a file you made. They arrive right away, before the rest of your reply.",
  parameters: Schema.Struct({
    files: Schema.NonEmptyArray(Schema.String)
      .check(Schema.isMaxLength(filesPerMessage))
      .annotate({ description: "Paths, relative to the working folder or absolute." }),
    originals: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        "Chat apps shrink pictures. Set this when someone asks for the original or full quality.",
    }),
  }),
  replay: "safe",
  run: ({ files, originals }, { threadId }) =>
    Effect.map(
      Effect.forEach([...new Set(files)], (path) => kept(threadId, path)),
      (sent) => ({
        content: text(
          `Sent. To send the same files again, even if they've changed since, use: ${sent.map(workspacePath).join(", ")}`,
        ),
        sent,
        ...(originals === true ? { originals } : {}),
      }),
    ),
});
