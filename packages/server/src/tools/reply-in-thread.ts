import { Effect, Schema } from "effect";

import { handOff } from "#thread/threads.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const replyInThread = makeTool({
  name: "thread__reply",
  description:
    "Answers the owner's message with this id in a thread forked from it, instead of in main. The thread answers it at once, and your turn in main ends once this reply's calls are done. Works only in main.",
  parameters: Schema.Struct({
    messageId: Schema.Int.annotate({ description: "The id in the message's <message> tag." }),
  }),
  replay: "safe",
  execution: "parallel",
  skippable: false,
  endsTurn: true,
  run: ({ messageId }, { threadId }) =>
    handOff(threadId, messageId).pipe(
      Effect.map((thread) =>
        text(
          `Message ${messageId} is being answered in thread ${thread}. Don't answer it in main.`,
        ),
      ),
      Effect.catch((error) =>
        error._tag === "CantHandOff"
          ? Effect.fail(new ToolFailed({ message: error.why }))
          : Effect.die(error),
      ),
    ),
});
