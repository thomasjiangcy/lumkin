import { Effect, Option } from "effect";

import { nameOf } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { memberOfPerson } from "#member/of-person.ts";
import { guestName, ownerId } from "#people.ts";
import { latestAuthor } from "#thread/events.ts";

export const speakerIn = Effect.fn("nooks.speakerIn")(function* (threadId: string) {
  const { id: owner } = yield* Member;
  const author = Option.getOrUndefined(yield* latestAuthor(threadId));

  if (author === undefined || author === (yield* ownerId())) {
    return { id: owner, name: (yield* nameOf(owner)) ?? "" };
  }
  const memberId = yield* memberOfPerson(author);
  const name = Option.getOrElse(yield* guestName(author), () => "");

  return memberId === undefined
    ? { id: author, name }
    : { id: memberId, name: (yield* nameOf(memberId)) ?? name };
});
