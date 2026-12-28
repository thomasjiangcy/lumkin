import { Effect, Schema } from "effect";

import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool } from "./tool.ts";

export const connectIOS = makeTool({
  name: "settings__connect_ios",
  description:
    "Asks the owner to connect the Lumkin app on their iPhone or iPad, with a card in the thread. They confirm it's them with their passkey, and the card then shows a code to scan with the app. You never see the code. You're told once the app is connected.",
  parameters: Schema.Struct({ message: cardMessage }),
  replay: "safe",
  run: ({ message }) => Effect.fail(new AskOwner({ asking: { kind: "ios", message } })),
});
