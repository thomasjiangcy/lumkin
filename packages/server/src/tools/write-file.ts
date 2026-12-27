import { Effect, Schema } from "effect";

import { writeAll } from "#environment/environment.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const writeFile = makeTool({
  name: "workspace__write",
  description:
    "Writes a text file, replacing it if it exists. Creates missing folders. The file changes only once all of it is written.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Relative to the working folder, or absolute." }),
    content: Schema.String,
  }),
  replay: "safe",
  run: ({ path, content }) => {
    const bytes = new TextEncoder().encode(content);

    return writeAll(path, bytes).pipe(
      Effect.as({ content: text(`Wrote ${bytes.length} bytes to ${path}.`), file: { path } }),
      Effect.mapError(({ message }) => new ToolFailed({ message })),
    );
  },
});
