import { Effect, Schema } from "effect";

import { writeAll } from "#environment/environment.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const writeFile = makeTool({
  name: "write_file",
  description:
    "Writes a text file, replacing it if it exists. Creates missing folders. The file changes only once all of it is written.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    content: Schema.String,
  }),
  // The same contents again leave the same file.
  replay: "safe",
  run: ({ path, content }) => {
    const bytes = new TextEncoder().encode(content);

    return writeAll(path, bytes).pipe(
      Effect.as(text(`Wrote ${bytes.length} bytes to ${path}.`)),
      Effect.mapError(({ message }) => new ToolFailed({ message })),
    );
  },
});
