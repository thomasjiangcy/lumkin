import { Effect, Schema } from "effect";

import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool } from "./tool.ts";

export const addSignIn = makeTool({
  name: "settings__add_sign_in",
  description:
    "Shows the owner a card to sign in to Lumkin on another of their own devices: in the browser of a phone, tablet or computer, or in the Lumkin app on an iPhone or iPad. Use it too when a link, such as a nook's, asks them to sign in on a device that doesn't have their passkey. They confirm it's them with the passkey they have, and the card then shows a code for the other device to scan, and a link to copy. A browser makes a passkey of its own there, and the ones they have keep working. It's never for someone else: settings__invite_person gives them their own Lumkin. You never see the code. You're told once the device is signed in.",
  parameters: Schema.Struct({ message: cardMessage }),
  replay: "safe",
  run: ({ message }) => Effect.fail(new AskOwner({ asking: { kind: "ios", message } })),
});
