import { randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

export const ownerId = Effect.fn("people.owner")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () => sql`select id from people where owner = 1`,
  });

  const { id } = yield* find(undefined);

  return id;
});

export const personFor = Effect.fn("people.personFor")(function* (
  provider: string,
  externalId: string,
  name: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const Person = Schema.Struct({ id: Id });
  const rename = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Person,
    execute: () => sql`
      update identities set name = ${name}
      where provider = ${provider} and external_id = ${externalId}
      returning person_id as id
    `,
  });
  const add = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Person,
    execute: () =>
      sql`insert into people ${sql.insert({ id: randomUUID(), created_at: now })} returning id`,
  });

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const known = yield* rename(undefined);

      if (Option.isSome(known)) {
        return known.value.id;
      }
      const { id } = yield* add(undefined);

      yield* sql`insert into identities ${sql.insert({
        id: randomUUID(),
        person_id: id,
        provider,
        external_id: externalId,
        name,
        created_at: now,
      })}`;

      return id;
    }),
  );
});

export const namesOf = Effect.fn("people.namesOf")(function* (
  provider: string,
  externalIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ readonly externalId: string; readonly name: string }>`
    select external_id as externalId, name from identities
    where provider = ${provider} and name <> '' and ${sql.in("external_id", externalIds)}
  `;

  return new Map(found.map(({ externalId, name }) => [externalId, name]));
});

export const ownerName = Effect.fn("people.ownerName")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly name: string }>`
    select identities.name from identities join people on people.id = person_id
    where owner = 1 and identities.name <> ''
    order by identities.created_at desc, identities.id limit 1
  `;

  return found?.name;
});

export const guestName = Effect.fn("people.guestName")(function* (personId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ name: Schema.String }),
    execute: (id) => sql`
      select coalesce(
        (select name from identities where person_id = people.id
          order by created_at desc, id limit 1), ''
      ) as name
      from people where id = ${id} and owner is null
    `,
  });

  return Option.map(yield* find(personId), ({ name }) => name);
});
