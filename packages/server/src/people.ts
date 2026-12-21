import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

export const ownerId = Effect.fn("people.owner")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`select id from people where owner = 1`,
  });

  const { id } = yield* find(undefined);

  return id;
});

export const isOwner = Effect.fn("people.isOwner")(function* (
  provider: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from identities join people on people.id = identities.person_id
    where people.owner = 1 and identities.provider = ${provider}
      and identities.external_id = ${externalId}
  `;

  return found.length > 0;
});

export const ownerAccount = Effect.fn("people.ownerAccount")(function* (provider: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ externalId: Schema.String }),
    execute: (provider) => sql`
      select identities.external_id as externalId
      from identities join people on people.id = identities.person_id
      where people.owner = 1 and identities.provider = ${provider}
      order by identities.id desc limit 1
    `,
  });

  return Option.map(yield* find(provider), ({ externalId }) => externalId);
});

export const personFor = Effect.fn("people.personFor")(function* (
  provider: string,
  externalId: string,
  name: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const Person = Schema.Struct({ id: Schema.Int });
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
    execute: () => sql`insert into people (created_at) values (${now}) returning id`,
  });

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const known = yield* rename(undefined);

      if (Option.isSome(known)) {
        return known.value.id;
      }
      const { id } = yield* add(undefined);

      yield* sql`insert into identities ${sql.insert({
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

export const guestName = Effect.fn("people.guestName")(function* (personId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ name: Schema.String }),
    execute: (id) => sql`
      select coalesce(
        (select name from identities where person_id = people.id order by id desc limit 1), ''
      ) as name
      from people where id = ${id} and owner is null
    `,
  });

  return Option.map(yield* find(personId), ({ name }) => name);
});
