import { Effect, Option } from "effect";

import type { GroupChat } from "#external/group-members.ts";
import { type Account, type Visitor, whoOpensNooks } from "#telegram/visits.ts";
import { groupOpening } from "./nooks.ts";

export type Opening = {
  readonly lumkin: string;
  readonly guest: { readonly account: Account; readonly group: GroupChat } | null;
};

export const openedBy = Effect.fn("nooks.openedBy")(function* (id: string, visitor: Visitor) {
  if (visitor.type === "member") {
    return Option.some<Opening>({ lumkin: visitor.id, guest: null });
  }
  const { account } = visitor;

  return Option.map(
    yield* groupOpening(id, account),
    ({ ownerId, provider, externalId }): Opening => ({
      lumkin: ownerId,
      guest: { account, group: { provider, externalId } },
    }),
  );
});

export const openedNow = Effect.fn("nooks.openedNow")(function* (id: string) {
  const visitor = yield* whoOpensNooks;

  return Option.isNone(visitor)
    ? Option.none<Opening>()
    : yield* Effect.orDie(openedBy(id, visitor.value));
});
