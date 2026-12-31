import { Effect, Option, Schema, Stream } from "effect";

import { Environment, FileError } from "#environment/environment.ts";
import { mediaTypeOf } from "#files/media-type.ts";
import { MaxUploadBytes, upload, UploadTooLarge } from "#files/uploads.ts";
import { largestShown } from "#thread/attachments.ts";
import { officeFile, textOf } from "./office-files.ts";
import { formatPage, pageArguments, readPage } from "./pages.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const failed = (path: string) => (error: FileError) =>
  new ToolFailed({
    message: error.reason === "NotFound" ? `${path} doesn't exist.` : error.message,
  });

const megabytes = (bytes: number) => `${bytes / 1024 ** 2} MB`;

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
  name: "workspace__read",
  description:
    "Reads lines of a text file, a page at a time, or shows a picture (PNG, JPEG, GIF, WebP, HEIC) or a PDF whole. Word, Excel and PowerPoint files are read as Markdown. For a large text file, read the part you need, or search it with the shell.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    ...pageArguments,
  }),
  replay: "safe",
  readOnly: true,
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
        return { content: yield* shown(path, mediaType.value, largest.value), file: { path } };
      }

      const lines = {
        ...(offset === undefined ? {} : { offset }),
        ...(limit === undefined ? {} : { limit }),
      };
      const office = officeFile(path, head);

      if (office !== undefined) {
        const page = yield* readPage(yield* textOf(path, office), lines);

        return {
          content: text(
            offset === undefined ? `${formatPage(page)}\n${office.more}` : formatPage(page, offset),
          ),
          file: { path },
        };
      }

      const page = yield* readPage(Stream.decodeText(env.readFile(path)), lines).pipe(
        Effect.mapError(failed(path)),
      );

      if (page.lines.some((line) => line.includes("\u0000"))) {
        return yield* new ToolFailed({ message: `${path} isn't a text file.` });
      }

      return { content: text(formatPage(page, offset)), file: { path } };
    }),
});
