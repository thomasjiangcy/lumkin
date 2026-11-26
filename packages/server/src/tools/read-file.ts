import { Effect, Schema, Stream } from "effect";

import { Environment } from "#environment/environment.ts";
import { formatPage, pageArguments, readPage } from "#text/pages.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const readFile = makeTool({
  name: "read_file",
  description:
    "Reads lines of a text file, a page at a time. For a large file, read the part you need, or search it with the shell.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    ...pageArguments,
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ path, offset, limit }) =>
    Effect.gen(function* () {
      const env = yield* Environment;
      const page = yield* readPage(Stream.decodeText(env.readFile(path)), {
        ...(offset === undefined ? {} : { offset }),
        ...(limit === undefined ? {} : { limit }),
      }).pipe(
        Effect.mapError(
          ({ reason, message }) =>
            new ToolFailed({ message: reason === "NotFound" ? `${path} doesn't exist.` : message }),
        ),
      );

      if (page.lines.some((line) => line.includes("\u0000"))) {
        return yield* new ToolFailed({ message: `${path} isn't a text file.` });
      }

      return text(formatPage(page, offset));
    }),
});
