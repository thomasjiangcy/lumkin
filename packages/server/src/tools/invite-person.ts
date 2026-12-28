import { Effect, Schema } from "effect";

import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool } from "./tool.ts";

export const invitePerson = makeTool({
  name: "settings__invite_person",
  description:
    "Shows the owner a card with a link that gives someone a Lumkin of their own here, for the owner to send them. Use it when the owner asks to invite someone, or to share you with them. You never see the link. You're told once they join.",
  parameters: Schema.Struct({
    name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
      description:
        'What to call them, exactly as the owner gives it: a first name, a full name, a nickname, whatever they choose. If they\'ve only said who it is, like "my wife", ask what name to use first.',
    }),
    message: cardMessage,
  }),
  replay: "safe",
  run: ({ name, message }) =>
    Effect.fail(new AskOwner({ asking: { kind: "invite", name, message } })),
});
