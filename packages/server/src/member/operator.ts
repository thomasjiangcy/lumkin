import { Effect } from "effect";

import { operatorId } from "#control/members.ts";
import { Member } from "./member.ts";
import { Members } from "./members.ts";

export const asOperator = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { open } = yield* Members;
    const id = yield* operatorId;

    return yield* effect.pipe(
      Effect.provideContext(yield* open(id)),
      Effect.provide(Member.layer(id)),
    );
  }).pipe(Effect.scoped, Effect.orDie);
