import { Command, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Id } from "@lumkin/api/ids.ts";

import { around, gap } from "@lumkin/words/around.ts";
import { textOf } from "#domain/thread.ts";
import { ReadOutput } from "#queries/read-output.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

const output = { thread: ThreadId, eventId: Id };

export const ToolOutputMessage = UiSchema.TaggedEnum({ RequestedAgain: {} });

export class ReadAgain extends Command.Service<ReadAgain>()("thread/ReadAgain", {
  args: output,
  invalidates: (args) => [ReadOutput.entry(args)],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export const ToolOutput = Html.component({
  name: "ToolOutput",
  props: Schema.Struct(output),
  model: Schema.Struct({}),
  message: ToolOutputMessage,
  queries: {
    output: { query: ReadOutput, args: ({ props }) => props, restore: false },
  },
}).make({
  init: () => ({}),
  update: {
    RequestedAgain: ($) => $.run(ReadAgain.make($.props)),
  },
  view: (h) =>
    AsyncResult.match(h.queries.output, {
      onInitial: () => h.p.class("tool-waits").children(words.threadLoading),
      onSuccess: ({ value }) => h.pre.class("tool-output").children(textOf(value.content)),
      onFailure: () =>
        h.p
          .class("failed")
          .attr("role", "status")
          .children(
            ...around(
              words.sentences({ first: words.threadOutputFailed, second: gap }),
              h.button
                .class("inline")
                .attr("type", "button")
                .on("click", ToolOutputMessage.RequestedAgain())
                .children(words.buttonsTryAgain),
            ),
          ),
    }),
});
