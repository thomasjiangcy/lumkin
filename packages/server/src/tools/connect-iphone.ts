import { Effect } from "effect";

import { AskOwner, makeTool, noArguments } from "./tool.ts";

export const connectIPhone = makeTool({
  name: "connect_iphone",
  description:
    "Asks the owner to connect the Lumkin app on their iPhone, with a card in the thread. They confirm it's them with their passkey, and the card then shows a code to scan with the app. You never see the code. You're told once the iPhone is connected.",
  parameters: noArguments,
  replay: "safe",
  run: () => Effect.fail(new AskOwner({ asking: { kind: "iphone" } })),
});
