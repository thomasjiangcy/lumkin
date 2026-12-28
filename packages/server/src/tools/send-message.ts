import { Effect, Schema } from "effect";

import { sendFromRun } from "#automations/messages.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

export const sendMessage = makeTool({
  name: "thread__send_message",
  description:
    "Sends a message to the owner, or to the group this automation was set up in, as you. It's the only thing you write here that anyone sees.",
  parameters: Schema.Struct({ text: Schema.String }),
  replay: "safe",
  run: ({ text: message }, { threadId, callId }) =>
    sendFromRun(threadId, callId, message).pipe(
      Effect.as(text("Sent.")),
      Effect.catch((error) =>
        error._tag === "CantSend"
          ? Effect.fail(new ToolFailed({ message: error.why }))
          : Effect.die(error),
      ),
    ),
});
