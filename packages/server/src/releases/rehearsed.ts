import { Cause, Console, Effect, Option, Schema } from "effect";

import { WhyNotUpdated } from "./request.ts";

export const rehearsed = "This release works with a copy of the data.";

const refused = "This release can't run here: ";

export type Rehearsal = { readonly worked: boolean; readonly because?: WhyNotUpdated | undefined };

export const rehearsalFrom = (said: string): Rehearsal => {
  const because = said.startsWith(refused) ? said.slice(refused.length).trim() : undefined;

  return {
    worked: said.trim() === rehearsed,
    because: Option.getOrUndefined(Schema.decodeUnknownOption(WhyNotUpdated)(because)),
  };
};

export const refusing = (whyNot: (error: unknown) => WhyNotUpdated) =>
  Effect.tapCause((cause: Cause.Cause<unknown>) =>
    Cause.hasInterruptsOnly(cause)
      ? Effect.void
      : Console.log(`${refused}${whyNot(Cause.squash(cause))}`),
  );
