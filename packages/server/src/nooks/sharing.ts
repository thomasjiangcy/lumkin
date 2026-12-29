import { Clock, Data, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import type { GroupChat } from "#external/group-members.ts";
import { groupsHere } from "#external/threads.ts";
import { Member } from "#member/member.ts";
import { ownerName } from "#people.ts";
import { NookChanges, whoHas } from "./changes.ts";
import { removeDraft } from "./draft.ts";
import type { Level, Nook } from "./nooks.ts";

export class CantShare extends Data.TaggedError("CantShare")<{ readonly why: string }> {}

const People = Schema.Struct({
  id: Id,
  name: Schema.NullOr(Schema.String),
  level: Schema.NullOr(Schema.String),
});

export const unnamed = "whoever set up this Lumkin";

const othersHere = Effect.fnUntraced(function* (nookId: string) {
  const control = yield* Control;
  const { id: me } = yield* Member;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: People,
    execute: (id) => control`
      select id, name, level from members
      left join nook_access on member_id = id and nook_id = ${id}
      where id <> ${me} order by members.created_at, id
    `,
  });

  return (yield* find(nookId)).map((person) => ({ ...person, name: person.name ?? unnamed }));
});

const nameMyself = Effect.gen(function* () {
  const control = yield* Control;
  const { id } = yield* Member;
  const name = yield* ownerName();

  if (name !== undefined) {
    yield* control`update members set name = ${name} where id = ${id} and name is null`;
  }
});

const shareWithPerson = Effect.fnUntraced(function* (
  nookId: string,
  memberId: string,
  level: Level | null,
) {
  const control = yield* Control;

  if (level === null) {
    yield* control`
      delete from nook_access where nook_id = ${nookId} and member_id = ${memberId}
    `;
    return yield* removeDraft(memberId, nookId);
  }
  yield* nameMyself;
  yield* control`
    insert into nook_access ${control.insert({
      nook_id: nookId,
      member_id: memberId,
      level,
      created_at: yield* Clock.currentTimeMillis,
    })}
    on conflict (nook_id, member_id) do update set level = excluded.level
  `;
  if (level !== "change") {
    yield* removeDraft(memberId, nookId);
  }
});

const shareWithGroup = Effect.fnUntraced(function* (
  nookId: string,
  { provider, externalId }: GroupChat,
  level: Level | null,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  if (level === null) {
    yield* control`
      delete from nook_groups
      where nook_id = ${nookId} and provider = ${provider} and external_id = ${externalId}
    `;
    return false;
  }
  if (level === "change") {
    return yield* new CantShare({
      why: "A group can see a nook or use it, but not have it changed.",
    });
  }
  yield* nameMyself;
  const share = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ postedAt: Schema.NullOr(Schema.Int) }),
    execute: () => control`
      insert into nook_groups ${control.insert({
        nook_id: nookId,
        provider,
        external_id: externalId,
        level,
        created_at: now,
      })}
      on conflict (nook_id, provider, external_id) do update set level = excluded.level
      returning posted_at as postedAt
    `,
  });

  return (yield* share(undefined)).postedAt === null;
});

export const shareNook = Effect.fn("nooks.share")(function* (
  { id: nookId }: Pick<Nook, "id">,
  name: string,
  level: Level | null,
) {
  const { tell } = yield* NookChanges;
  const everyone = [
    ...(yield* othersHere(nookId)).map((person) => ({ ...person, kind: "person" as const })),
    ...(yield* groupsHere()).map((group) => ({ ...group, kind: "group" as const })),
  ];
  const [found, another] = everyone.filter(
    (each) => each.name.trim().toLowerCase() === name.trim().toLowerCase(),
  );

  if (found === undefined) {
    const listed = everyone.map((each) =>
      each.kind === "group" ? `the group ${each.name}` : each.name,
    );

    return yield* new CantShare({
      why:
        listed.length === 0
          ? "Nobody else has a Lumkin here yet, and they haven't added you to a group."
          : `Nobody here is called ${name}. There's ${listed.join(", ")}.`,
    });
  }
  if (another !== undefined) {
    return yield* new CantShare({
      why: `More than one person or group here is called ${found.name}.`,
    });
  }
  const before = yield* whoHas(nookId);

  const shared =
    found.kind === "group"
      ? { ...found, unposted: yield* shareWithGroup(nookId, found, level) }
      : found;

  if (found.kind === "person") {
    yield* shareWithPerson(nookId, found.id, level);
  }
  yield* tell({ nookId, memberIds: [...new Set([...before, ...(yield* whoHas(nookId))])] });

  return shared;
});
