import { Effect, Option, Schema, Stream } from "effect";

import { Environment, FileError } from "#environment/environment.ts";
import { MaxUploadBytes, upload, UploadTooLarge } from "#files/uploads.ts";
import { largestShown } from "#thread/attachments.ts";
import { formatPage, pageArguments, readPage } from "./pages.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const bytesOf = (text: string) => Array.from(text, (character) => character.charCodeAt(0));

const startsWith = (head: Uint8Array, bytes: ReadonlyArray<number>, at = 0) =>
  bytes.every((byte, index) => head[at + index] === byte);

/** What a file is by its first bytes, if it's a picture or a PDF, whatever it's called. */
const mediaTypeOf = (head: Uint8Array) =>
  startsWith(head, [0x89, ...bytesOf("PNG\r\n\u001a\n")])
    ? Option.some("image/png")
    : startsWith(head, [0xff, 0xd8, 0xff])
      ? Option.some("image/jpeg")
      : startsWith(head, bytesOf("GIF87a")) || startsWith(head, bytesOf("GIF89a"))
        ? Option.some("image/gif")
        : startsWith(head, bytesOf("RIFF")) && startsWith(head, bytesOf("WEBP"), 8)
          ? Option.some("image/webp")
          : startsWith(head, bytesOf("%PDF-"))
            ? Option.some("application/pdf")
            : Option.none();

const failed = (path: string) => (error: FileError) =>
  new ToolFailed({
    message: error.reason === "NotFound" ? `${path} doesn't exist.` : error.message,
  });

const megabytes = (bytes: number) => `${bytes / 1024 ** 2} MB`;

/** Kept with the owner's files, and given to the model as itself, if it isn't too large. */
const shown = Effect.fnUntraced(function* (path: string, mediaType: string, largest: number) {
  const env = yield* Environment;
  const what = mediaType === "application/pdf" ? "a PDF" : "a picture";
  const kept = yield* upload(env.readFile(path), mediaType).pipe(
    Effect.provideService(MaxUploadBytes, largest),
    Effect.map(Option.some),
    Effect.catch((error) =>
      error instanceof UploadTooLarge
        ? Effect.succeed(Option.none())
        : error instanceof FileError
          ? Effect.fail(failed(path)(error))
          : Effect.die(error),
    ),
  );

  if (Option.isNone(kept)) {
    return text(
      `${path} is ${what} larger than ${megabytes(largest)}, the most that can be shown.`,
    );
  }

  return [
    { type: "text" as const, text: `${path} is ${what}:` },
    {
      type: "file" as const,
      ...kept.value,
      name: path.split(/[\\/]/).at(-1) ?? path,
    },
  ];
});

export const readFile = makeTool({
  name: "read_file",
  description:
    "Reads lines of a text file, a page at a time, or shows a picture (PNG, JPEG, GIF, WebP) or a PDF whole. For a large text file, read the part you need, or search it with the shell.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    ...pageArguments,
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ path, offset, limit }) =>
    Effect.gen(function* () {
      const env = yield* Environment;
      const head = yield* Stream.runHead(env.readFile(path)).pipe(Effect.mapError(failed(path)));
      const mediaType = Option.flatMap(head, mediaTypeOf);
      const largest = Option.flatMap(mediaType, (type) =>
        Option.fromUndefinedOr(largestShown(type)),
      );

      if (Option.isSome(mediaType) && Option.isSome(largest)) {
        return yield* shown(path, mediaType.value, largest.value);
      }

      const page = yield* readPage(Stream.decodeText(env.readFile(path)), {
        ...(offset === undefined ? {} : { offset }),
        ...(limit === undefined ? {} : { limit }),
      }).pipe(Effect.mapError(failed(path)));

      if (page.lines.some((line) => line.includes("\u0000"))) {
        return yield* new ToolFailed({ message: `${path} isn't a text file.` });
      }

      return text(formatPage(page, offset));
    }),
});
