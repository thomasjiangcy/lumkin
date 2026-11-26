import { Effect, Schema } from "effect";

import { readText } from "#outputs/outputs.ts";
import { formatPage, pageArguments, readPage } from "#text/pages.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const readOutput = makeTool({
  name: "read_output",
  description:
    "Reads lines of a tool result that was too long to show whole, a page at a time. The result says which call_id and offset to use.",
  parameters: Schema.Struct({
    call_id: Schema.String.annotate({
      description: "The call_id named where the result was shortened.",
    }),
    ...pageArguments,
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ call_id, offset, limit }, { conversationId }) =>
    readPage(readText({ conversationId, callId: call_id }), {
      ...(offset === undefined ? {} : { offset }),
      ...(limit === undefined ? {} : { limit }),
    }).pipe(
      Effect.map((page) => text(formatPage(page, offset))),
      Effect.mapError(
        ({ reason, message }) =>
          new ToolFailed({
            message:
              reason === "NotFound" ? `No output is kept for call_id "${call_id}".` : message,
          }),
      ),
    ),
});
