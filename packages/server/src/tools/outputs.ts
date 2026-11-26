import { Effect, Schema, Stream } from "effect";

import { type OutputError, OutputStore } from "#outputs/outputs.ts";
import { cutLine, formatPage, pageArguments, readPage } from "./lines.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const maxMatches = 100;
const matchBytes = 300;

const callId = Schema.String.annotate({
  description: "The call_id named where the result was shortened.",
});

const toFailure =
  (id: string) =>
  ({ reason, message }: OutputError) =>
    new ToolFailed({
      message: reason === "NotFound" ? `No output is kept for call_id "${id}".` : message,
    });

const outputText = (conversationId: number, id: string) =>
  Effect.gen(function* () {
    const store = yield* OutputStore;

    return Stream.decodeText(store.read({ conversationId, callId: id }));
  }).pipe(Stream.unwrap);

export const readOutput = makeTool({
  name: "read_output",
  description:
    "Reads lines of a tool result that was too long to show whole, a page at a time. The result says which call_id and offset to use.",
  parameters: Schema.Struct({ call_id: callId, ...pageArguments }),
  replay: "safe",
  execution: "parallel",
  run: ({ call_id, offset, limit }, { conversationId }) =>
    readPage(outputText(conversationId, call_id), {
      ...(offset === undefined ? {} : { offset }),
      ...(limit === undefined ? {} : { limit }),
    }).pipe(
      Effect.map((page) => text(formatPage(page, offset))),
      Effect.mapError(toFailure(call_id)),
    ),
});

const compile = (pattern: string) =>
  Effect.try({
    try: () => new RegExp(pattern),
    catch: (error) =>
      new ToolFailed({ message: `The pattern isn't a valid regular expression: ${String(error)}` }),
  });

export const grepOutput = makeTool({
  name: "grep_output",
  description: `Finds the lines that match a JavaScript regular expression in a tool result that was too long to show whole. Returns up to ${maxMatches} lines with their numbers, for read_output's offset.`,
  parameters: Schema.Struct({ call_id: callId, pattern: Schema.String }),
  replay: "safe",
  execution: "parallel",
  run: ({ call_id, pattern }, { conversationId }) =>
    Effect.gen(function* () {
      const regex = yield* compile(pattern);
      const matches: Array<string> = [];
      let more = false;

      yield* outputText(conversationId, call_id).pipe(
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
        Effect.mapError(toFailure(call_id)),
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
