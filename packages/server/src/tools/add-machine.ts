import { Effect, Schema } from "effect";

import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool } from "./tool.ts";

export const addMachine = makeTool({
  name: "machines__add",
  description:
    "Asks the owner to add one of their own computers, a Linux machine or a Mac with Apple silicon, with a card in the thread. The card has a command for them to run on that computer, and you're told its name once it has joined. Once it has stayed connected for a minute it gets itself ready to run sandboxes, which keeps about 600 MB on it. You can't run anything on it yet.",
  parameters: Schema.Struct({ message: cardMessage }),
  replay: "safe",
  run: ({ message }) => Effect.fail(new AskOwner({ asking: { kind: "machine", message } })),
});
