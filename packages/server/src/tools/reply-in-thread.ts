import { Effect, Schema } from "effect";

import { handOff } from "#thread/threads.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const replyInThread = makeTool({
  name: "reply_in_thread",
  description:
    "Answers one of the owner's messages in a thread of its own, in place of main. Give the id from its <message> tag. The thread sees main up to that message and answers it at once, while main goes on. Once the calls in your reply are done, your turn in main ends, so say anything for main in the same reply. Use it for work that takes a while or several steps, such as searching, comparing or booking, and when the owner has sent separate asks at once: one call for each message, all in the same reply. Quick questions and back-and-forth stay in main.",
  parameters: Schema.Struct({ messageId: Schema.Int }),
  // Handed again, the same thread.
  replay: "safe",
  execution: "parallel",
  run: ({ messageId }, { threadId }) =>
    handOff(threadId, messageId).pipe(
      Effect.map(() => text(`Message ${messageId} is answered in its thread.`)),
      Effect.catch((error) =>
        error._tag === "CantHandOff"
          ? Effect.fail(new ToolFailed({ message: error.why }))
          : Effect.die(error),
      ),
    ),
});
