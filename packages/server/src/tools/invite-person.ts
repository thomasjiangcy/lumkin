import { Effect, Schema } from "effect";

import { AskOwner, makeTool } from "./tool.ts";

export const invitePerson = makeTool({
  name: "invite_person",
  description:
    "Shows the owner a card with a link that gives someone a Lumkin of their own here, for the owner to send them. Use it when the owner asks to invite someone, or to share you with them. You never see the link. You're told once they join.",
  parameters: Schema.Struct({
    name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
      description:
        "Their own name, like Ana. They're called this from the start, so it's never who they are to the owner, like \"my wife\". If you don't know it, ask the owner before using this.",
    }),
  }),
  replay: "safe",
  run: ({ name }) => Effect.fail(new AskOwner({ asking: { kind: "invite", name } })),
});
