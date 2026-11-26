import { Effect, Schema, Stream } from "effect";

import { Environment, type FileError, writeAll } from "#environment/environment.ts";
import { formatPage, pageArguments, readPage } from "./lines.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const path = Schema.String.annotate({
  description: "Relative to the working folder, or absolute.",
});

const toFailure = ({ reason, path, message }: FileError) =>
  new ToolFailed({ message: reason === "NotFound" ? `${path} doesn't exist.` : message });

export const readFile = makeTool({
  name: "read_file",
  description:
    "Reads lines of a text file, a page at a time. For a large file, read the part you need, or search it with the shell.",
  parameters: Schema.Struct({ path, ...pageArguments }),
  replay: "safe",
  execution: "parallel",
  run: ({ path, offset, limit }) =>
    Effect.gen(function* () {
      const env = yield* Environment;
      const page = yield* readPage(Stream.decodeText(env.readFile(path)), {
        ...(offset === undefined ? {} : { offset }),
        ...(limit === undefined ? {} : { limit }),
      }).pipe(Effect.mapError(toFailure));

      if (page.lines.some((line) => line.includes("\u0000"))) {
        return yield* new ToolFailed({ message: `${path} isn't a text file.` });
      }

      return text(formatPage(page, offset));
    }),
});

export const writeFile = makeTool({
  name: "write_file",
  description:
    "Writes a text file, replacing it if it exists. Creates missing folders. The file changes only once all of it is written.",
  parameters: Schema.Struct({ path, content: Schema.String }),
  // The same contents again leave the same file.
  replay: "safe",
  run: ({ path, content }) => {
    const bytes = new TextEncoder().encode(content);

    return writeAll(path, bytes).pipe(
      Effect.as(text(`Wrote ${bytes.length} bytes to ${path}.`)),
      Effect.mapError(toFailure),
    );
  },
});
