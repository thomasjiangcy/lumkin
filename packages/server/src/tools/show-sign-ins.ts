import { Effect, Schema } from "effect";

import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool } from "./tool.ts";

export const showSignIns = makeTool({
  name: "settings__show_sign_ins",
  description:
    "Shows the owner every browser and device where they're signed in to Lumkin, with a card in the thread. There they can sign out any of them, such as a lost phone or an old laptop. With more than one passkey, they can also remove one there, which stops it from signing in again. Only they can do either. You're told what's left once they close the card.",
  parameters: Schema.Struct({ message: cardMessage }),
  replay: "safe",
  run: ({ message }) => Effect.fail(new AskOwner({ asking: { kind: "sign-ins", message } })),
});
