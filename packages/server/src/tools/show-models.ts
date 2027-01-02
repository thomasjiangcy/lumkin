import { Effect, Schema } from "effect";

import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool } from "./tool.ts";

export const showModels = makeTool({
  name: "settings__show_models",
  description:
    "Shows the owner a card in the thread with the model you think with and how hard you think. There they can choose another from any provider they've connected, or connect another provider. Use it when they want to see or choose models without naming one. If they name one, use settings__update instead. You're told what they chose.",
  parameters: Schema.Struct({ message: cardMessage }),
  replay: "safe",
  run: ({ message }) => Effect.fail(new AskOwner({ asking: { kind: "models", message } })),
});
