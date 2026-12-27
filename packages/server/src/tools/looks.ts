import { Effect, Schema } from "effect";

import { CantAutomate, cancelTimeToLook } from "#automations/automations.ts";
import { when } from "#automations/described.ts";
import { holdUntilNext, lookAgainAt } from "#looks/later.ts";
import { sendMessage } from "./send-message.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const told = <A, E, R>(effect: Effect.Effect<A, E | CantAutomate, R>) =>
  Effect.catch(effect, (error) =>
    error instanceof CantAutomate
      ? Effect.fail(new ToolFailed({ message: error.why }))
      : Effect.die(error),
  );

const words = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2000));

export const interrupt = makeTool({
  name: "thread__send_message",
  description:
    "Interrupts the owner with a message in their private chat, as you, for what can't wait. It's the only thing you write here that anyone sees.",
  parameters: Schema.Struct({
    text: Schema.String,
    too_late: Schema.String.annotate({
      description: "What goes wrong if they only hear it when you next look at everything.",
    }),
  }),
  replay: "safe",
  run: ({ text }, context) => sendMessage.run({ text }, context),
});

export const holdMessage = makeTool({
  name: "thread__hold_message",
  description:
    "Holds a message until you next look at everything. You'll then check whether it still matters, and send everything that does in one message.",
  parameters: Schema.Struct({
    text: words.annotate({ description: "What to tell them, and what to check again first." }),
  }),
  replay: "unsafe",
  run: ({ text: message }, { threadId }) =>
    told(
      Effect.gen(function* () {
        return text(`Held for ${yield* when(yield* holdUntilNext(threadId, message))}.`);
      }),
    ),
});

export const lookAgain = makeTool({
  name: "schedule__look_again",
  description:
    "Sets a time for you to look across everything again, for something that'll matter then.",
  parameters: Schema.Struct({
    at: Schema.String.annotate({
      description: "When, in the owner's time zone, like 2026-12-25T09:00.",
    }),
    why: words.annotate({ description: "What to look for then." }),
  }),
  replay: "unsafe",
  run: ({ at, why }, { threadId }) =>
    told(
      Effect.gen(function* () {
        const made = yield* lookAgainAt(threadId, at, why);

        return text(`Set for ${yield* when(made)}. Its id is ${made.id}.`);
      }),
    ),
});

export const cancelLook = makeTool({
  name: "schedule__cancel_look",
  description: "Cancels a time you set with schedule__look_again.",
  parameters: Schema.Struct({
    id: Schema.String.annotate({ description: "Its id, from schedule__list." }),
  }),
  replay: "unsafe",
  run: ({ id }) => told(Effect.as(cancelTimeToLook(id), text("Cancelled."))),
});
