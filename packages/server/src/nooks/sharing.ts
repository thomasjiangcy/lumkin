import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import type { Sharing } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { nameMyself, unnamed } from "#control/members.ts";
import type { GroupChat } from "#external/group-members.ts";
import { groupsHere } from "#external/threads.ts";
import { Member } from "#member/member.ts";
import { NookChanges, whoHas } from "./changes.ts";
import { removeDraft } from "./draft.ts";
import { Level, type Nook } from "./nooks.ts";

export class CantShare extends Data.TaggedError("CantShare")<{ readonly why: string }> {}

const notChangedByAGroup = Effect.fail(
  new CantShare({ why: "A group can see a nook or use it, but not have it changed." }),
);

const People = Schema.Struct({
  id: Id,
  name: Schema.NullOr(Schema.String),
  level: Schema.NullOr(Level),
});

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
    return yield* notChangedByAGroup;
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

const someoneCalled = Effect.fnUntraced(function* (nookId: string, name: string) {
  const everyone = [
    ...(yield* othersHere(nookId)).map((person) => ({ ...person, kind: "person" as const })),
    ...(yield* groupsHere()).map((group) => ({ ...group, kind: "group" as const })),
  ];
  const wanted = name.trim().toLowerCase();
  const [found, another] = everyone.filter(
    (each) => each.id === wanted || each.name.trim().toLowerCase() === wanted,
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
  return found;
});

const levelIn = Effect.fnUntraced(function* (nookId: string, group: GroupChat) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ level: Level }),
    execute: () => control`
      select level from nook_groups
      where nook_id = ${nookId} and provider = ${group.provider}
        and external_id = ${group.externalId}
    `,
  });

  return Option.map(yield* find(undefined), ({ level }) => level);
});

const reach = (level: Level | null) => (level === null ? -1 : Level.literals.indexOf(level));

export const nookToAllow = Effect.fn("nooks.toAllow")(function* (
  { id, name }: Pick<Nook, "id" | "name">,
  person: string,
  level: Level,
) {
  const found = yield* someoneCalled(id, person);

  if (found.kind === "group" && level === "change") {
    return yield* notChangedByAGroup;
  }
  const before = found.kind === "group" ? Option.getOrNull(yield* levelIn(id, found)) : found.level;

  return reach(level) > reach(before)
    ? Option.some<typeof Sharing.Type>({
        what: { kind: "nook", id, name, level },
        with: { kind: found.kind, id: found.id, name: found.name },
      })
    : Option.none();
});

export const shareNook = Effect.fn("nooks.share")(function* (
  { id: nookId }: Pick<Nook, "id">,
  name: string,
  level: Level | null,
) {
  const { tell } = yield* NookChanges;
  const found = yield* someoneCalled(nookId, name);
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
