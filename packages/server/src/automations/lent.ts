import { Effect, Option } from "effect";

import { type GroupChat, GroupMembers } from "#external/group-members.ts";
import { accountsOfPerson, memberOfPerson } from "#member/of-person.ts";
import { OtherLumkins } from "#member/others.ts";
import { ownerId } from "#people.ts";
import { latestAuthor } from "#thread/events.ts";

export const modelLentTo = Effect.fn("automations.modelLentTo")(function* (
  runThreadId: string,
  group: GroupChat,
) {
  const person = Option.getOrUndefined(yield* latestAuthor(runThreadId));

  if (person === undefined || person === (yield* ownerId())) {
    return undefined;
  }
  const account = (yield* accountsOfPerson(person)).find(
    ({ provider }) => provider === group.provider,
  );
  const memberId = yield* memberOfPerson(person);

  if (account === undefined || memberId === undefined) {
    return undefined;
  }
  if (!(yield* (yield* GroupMembers).has(group, account.externalId))) {
    return undefined;
  }
  const lumkin = Option.getOrUndefined(yield* (yield* OtherLumkins).find(memberId));
  const model = lumkin === undefined ? undefined : Option.getOrUndefined(yield* lumkin.model);

  return model === undefined ? undefined : { lentBy: memberId, model: model.layer };
});
