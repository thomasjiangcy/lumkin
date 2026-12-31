import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { CantAutomate } from "#automations/automations.ts";
import { when } from "#automations/described.ts";
import { cancelLookAgain, holdUntil, lookAgainAt } from "#looks/later.ts";
import { checkHabit, CantOffer } from "#offers/habit.ts";
import { recordOffers } from "#offers/made.ts";
import { Offer } from "#offers/offer.ts";
import type { Offerable } from "#offers/offerable.ts";
import { sendMessage } from "./send-message.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const told = <A, E, R>(effect: Effect.Effect<A, E | CantAutomate | CantOffer, R>) =>
  Effect.catch(effect, (error) =>
    error instanceof CantAutomate || error instanceof CantOffer
      ? Effect.fail(new ToolFailed({ message: error.why }))
      : Effect.die(error),
  );

const words = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2000));

export const sendNow = makeTool({
  name: "thread__send_message",
  description:
    "Sends the owner a message in their private chat now, as you. It's the only thing you write here that anyone sees.",
  parameters: Schema.Struct({
    text: Schema.String,
    why_now: Schema.String.annotate({
      description: "Why now is the best time for it.",
    }),
  }),
  replay: "safe",
  run: ({ text }, context) => sendMessage.run({ text }, context),
});

export const holdMessage = (offerable: ReadonlyArray<Offerable>) =>
  makeTool({
    name: "thread__hold_message",
    description:
      "Holds a message until the time it would help them most. You'll get it back then, to check whether it still matters before you send it.",
    parameters: Schema.Struct({
      text: words.annotate({ description: "What to tell them, and what to check again first." }),
      until: Schema.String.annotate({
        description:
          "When, in the owner's time zone, like 2026-12-25T09:00. If you've already held something for a time that suits this too, give the same time.",
      }),
      offer: Schema.optionalKey(
        Schema.Struct({
          what: Offer,
          about: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
            description:
              'What it would take care of, in a few words, like "the list of school dates".',
          }),
          messages: Schema.Array(Schema.Int).annotate({
            description:
              "The ids of the messages where they did it, at least three from the last 30 days. Look them up with history__query.",
          }),
        }),
      ).annotate({
        description:
          "Only when the message offers to do something for them that they don't use yet.",
      }),
    }),
    replay: "unsafe",
    run: ({ text: message, until, offer }, { threadId }) =>
      told(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const held = yield* sql.withTransaction(
            Effect.gen(function* () {
              if (offer !== undefined) {
                if (!offerable.some((each) => each.offer === offer.what)) {
                  return yield* new CantOffer({
                    why: "Not held. They already use it, you've offered it before, or it can't be set up here.",
                  });
                }
                yield* checkHabit(offer.messages);
              }
              const made = yield* holdUntil(threadId, until, message);

              if (offer !== undefined) {
                yield* recordOffers(
                  made.threadId,
                  [{ offer: offer.what, about: offer.about }],
                  made.id,
                );
              }

              return made;
            }),
          );

          return text(`Held for ${yield* when(held)}.`);
        }),
      ),
  });

export const lookAgain = makeTool({
  name: "schedule__look_again",
  description: "Sets a time for you to look again, for something that'll matter then.",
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
  run: ({ id }, { threadId }) => told(Effect.as(cancelLookAgain(threadId, id), text("Cancelled."))),
});
