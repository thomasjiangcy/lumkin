import { Effect, Schema, Stream } from "effect";

import { readText } from "./outputs/outputs.ts";
import { cutLine } from "./pages.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const maxMatches = 100;
const matchBytes = 300;

const compile = (pattern: string) =>
  Effect.try({
    try: () => new RegExp(pattern),
    catch: (error) =>
      new ToolFailed({ message: `The pattern isn't a valid regular expression: ${String(error)}` }),
  });

export const grepOutput = makeTool({
  name: "outputs__grep",
  description: `Finds the lines that match a JavaScript regular expression in a tool result that was too long to show whole. Returns up to ${maxMatches} lines with their numbers, for outputs__read's offset.`,
  parameters: Schema.Struct({
    call_id: Schema.String.annotate({
      description: "The call_id named where the result was shortened.",
    }),
    pattern: Schema.String,
  }),
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: ({ call_id, pattern }, { threadId }) =>
    Effect.gen(function* () {
      const regex = yield* compile(pattern);
      const matches: Array<string> = [];
      let more = false;

      yield* readText({ threadId, callId: call_id }).pipe(
        Stream.splitLines,
        Stream.zipWithIndex,
        Stream.filter(([line]) => regex.test(line)),
        Stream.runForEachWhile(([line, index]) =>
          Effect.sync(() => {
            if (matches.length >= maxMatches) {
              more = true;
              return false;
            }
            matches.push(`${index + 1}: ${cutLine(line, matchBytes)}`);
            return true;
          }),
        ),
        Effect.mapError(
          ({ reason, message }) =>
            new ToolFailed({
              message:
                reason === "NotFound" ? `No output is kept for call_id "${call_id}".` : message,
            }),
        ),
      );

      if (matches.length === 0) {
        return text("No lines match.");
      }

      return text(
        more
          ? `${matches.join("\n")}\n[The first ${maxMatches} matches. Narrow the pattern for others.]`
          : matches.join("\n"),
      );
    }),
});
