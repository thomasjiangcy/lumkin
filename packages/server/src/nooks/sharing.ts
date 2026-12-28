import { Clock, Data, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { Member } from "#member/member.ts";
import { ownerName } from "#people.ts";
import { NookChanges, whoHas } from "./changes.ts";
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

export const shareNook = Effect.fn("nooks.share")(function* (
  { id: nookId }: Pick<Nook, "id">,
  name: string,
  level: Level | null,
) {
  const control = yield* Control;
  const { tell } = yield* NookChanges;
  const people = yield* othersHere(nookId);
  const [person, another] = people.filter(
    (each) => each.name.toLowerCase() === name.trim().toLowerCase(),
  );

  if (person === undefined) {
    return yield* new CantShare({
      why:
        people.length === 0
          ? "Nobody else has a Lumkin here yet."
          : `Nobody here is called ${name}. There's ${people.map((each) => each.name).join(", ")}.`,
    });
  }
  if (another !== undefined) {
    return yield* new CantShare({ why: `More than one person here is called ${person.name}.` });
  }
  const before = yield* whoHas(nookId);

  if (level === null) {
    yield* control`
      delete from nook_access where nook_id = ${nookId} and member_id = ${person.id}
    `;
  } else {
    yield* nameMyself;
    yield* control`
      insert into nook_access ${control.insert({
        nook_id: nookId,
        member_id: person.id,
        level,
        created_at: yield* Clock.currentTimeMillis,
      })}
      on conflict (nook_id, member_id) do update set level = excluded.level
    `;
  }
  yield* tell({ nookId, memberIds: [...new Set([...before, person.id])] });

  return person;
});
