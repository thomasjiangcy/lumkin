import { Effect } from "effect";

import { operatorId } from "#control/members.ts";
import { Members } from "./members.ts";

export const asOperator = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { open } = yield* Members;

    return yield* Effect.provideContext(effect, yield* open(yield* operatorId));
  }).pipe(Effect.scoped, Effect.orDie);
