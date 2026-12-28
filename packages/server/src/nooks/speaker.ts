import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { accountOwner } from "#control/linked.ts";
import { nameOf } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { guestName, ownerId } from "#people.ts";
import { latestAuthor } from "#thread/events.ts";

const Account = Schema.Struct({ provider: Schema.String, externalId: Schema.String });

const accountsOfPerson = Effect.fnUntraced(function* (personId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Account,
    execute: (id) => sql`
      select provider, external_id as externalId from identities where person_id = ${id}
      order by created_at, id
    `,
  });

  return yield* find(personId);
});

const memberWho = Effect.fnUntraced(function* (personId: string) {
  for (const { provider, externalId } of yield* accountsOfPerson(personId)) {
    const memberId = yield* accountOwner(provider, externalId);

    if (Option.isSome(memberId)) {
      return memberId.value;
    }
  }
  return undefined;
});

export const speakerIn = Effect.fn("nooks.speakerIn")(function* (threadId: string) {
  const { id: owner } = yield* Member;
  const author = Option.getOrUndefined(yield* latestAuthor(threadId));

  if (author === undefined || author === (yield* ownerId())) {
    return { id: owner, name: (yield* nameOf(owner)) ?? "" };
  }
  const memberId = yield* memberWho(author);
  const name = Option.getOrElse(yield* guestName(author), () => "");

  return memberId === undefined
    ? { id: author, name }
    : { id: memberId, name: (yield* nameOf(memberId)) ?? name };
});
