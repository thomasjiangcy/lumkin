import { Effect, Option, Schema, Stream } from "effect";

import { filesPerMessage } from "@lumkin/api";
import { Environment } from "#environment/environment.ts";
import { mediaTypeNamed, mediaTypeOf } from "#files/media-type.ts";
import { upload } from "#files/uploads.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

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

const kept = Effect.fnUntraced(function* (path: string) {
  const { readFile } = yield* Environment;
  const name = nameIn(path);

  return yield* Stream.runHead(readFile(path)).pipe(
    Effect.map((head) =>
      Option.getOrElse(Option.flatMap(head, mediaTypeOf), () => mediaTypeNamed(name)),
    ),
    Effect.flatMap((mediaType) => upload(readFile(path), mediaType)),
    Effect.map((stored) => ({ type: "file" as const, ...stored, name })),
    Effect.catchTags({
      FileError: (error) => Effect.fail(whyNot(path, error)),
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
  name: "send_files",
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
  run: ({ files, originals }) =>
    Effect.map(Effect.forEach([...new Set(files)], kept), (sent) => ({
      content: text(`Sent ${sent.map(({ name }) => name).join(", ")}.`),
      sent,
      ...(originals === true ? { originals } : {}),
    })),
});
