import { Effect } from "effect";

import { AskOwner, makeTool, noArguments } from "./tool.ts";

export const showSignIns = makeTool({
  name: "settings__show_sign_ins",
  description:
    "Shows the owner every browser and device where they're signed in to Lumkin, with a card in the thread. There they can sign out any of them, such as a lost phone or an old laptop. Only they can sign something out. You're told what's left once they close the card.",
  parameters: noArguments,
  replay: "safe",
  run: () => Effect.fail(new AskOwner({ asking: { kind: "sign-ins" } })),
});
