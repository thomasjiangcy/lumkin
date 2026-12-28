import { randomUUID } from "node:crypto";

import { Clock, Data, Duration, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";

export const deletedFor = Duration.days(30);

const Nook = Schema.Struct({
  id: Id,
  ownerId: Id,
  name: Schema.String,
  identifier: Schema.String,
  about: Schema.String,
  scene: Schema.String,
  keepUpdated: Schema.String,
  changedAt: Schema.NullOr(Schema.Int),
});

export type Nook = typeof Nook.Type;

export class CantNameNook extends Data.TaggedError("CantNameNook")<{ readonly why: string }> {}

const columns = `id, owner_id as ownerId, name, identifier, about, scene,
  keep_updated as keepUpdated, changed_at as changedAt`;

const reserved = new Set(
  `email docs console await break case catch class const continue debugger default delete do else
  enum export extends false finally for function if implements import in instanceof interface let new
  null package private protected public return static super switch this throw true try typeof
  undefined var void while with yield`.split(/\s+/),
);

export const nooksOf = Effect.fn("nooks.of")(function* (ownerId: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Nook,
    execute: (id) => control`
      select ${control.literal(columns)} from nooks
      where owner_id = ${id} and deleted_at is null order by created_at, id
    `,
  });

  return yield* find(ownerId);
});

export const nookWith = Effect.fn("nooks.with")(function* (id: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Nook,
    execute: (id) => control`
      select ${control.literal(columns)} from nooks where id = ${id} and deleted_at is null
    `,
  });

  return yield* find(id);
});

export const nookNamed = Effect.fn("nooks.named")(function* (ownerId: string, name: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Nook,
    execute: (name) => control`
      select ${control.literal(columns)} from nooks
      where owner_id = ${ownerId} and name = ${name} and deleted_at is null
    `,
  });

  return yield* find(name.trim());
});

const refuseNames = Effect.fnUntraced(function* (
  { ownerId, name, identifier }: Pick<Nook, "ownerId" | "name" | "identifier">,
  taken: ReadonlySet<string>,
) {
  if (name.trim() === "") {
    return yield* new CantNameNook({ why: "A nook needs a name." });
  }
  if (!/^[a-z][a-zA-Z0-9]{0,29}$/.test(identifier)) {
    return yield* new CantNameNook({
      why: `The identifier "${identifier}" has to be a short English word in plain letters, such as "recipes".`,
    });
  }
  if (reserved.has(identifier) || taken.has(identifier)) {
    return yield* new CantNameNook({
      why: `The identifier "${identifier}" already means something in scripts. Pick another.`,
    });
  }
  for (const nook of yield* nooksOf(ownerId)) {
    if (nook.name.toLowerCase() === name.trim().toLowerCase()) {
      return yield* new CantNameNook({ why: `There's already a nook called ${nook.name}.` });
    }
    if (nook.identifier === identifier) {
      return yield* new CantNameNook({
        why: `The nook ${nook.name} already uses the identifier "${identifier}". Pick another.`,
      });
    }
  }
});

export const addNook = Effect.fn("nooks.add")(function* (
  nook: Pick<Nook, "ownerId" | "name" | "identifier" | "about" | "scene">,
  taken: ReadonlySet<string> = new Set(),
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const id = randomUUID();

  yield* refuseNames(nook, taken).pipe(
    Effect.andThen(
      control`insert into nooks ${control.insert({
        id,
        owner_id: nook.ownerId,
        name: nook.name.trim(),
        identifier: nook.identifier,
        about: nook.about,
        scene: nook.scene,
        created_at: now,
      })}`,
    ),
    control.withTransaction,
  );

  return id;
});

export const deleteNook = Effect.fn("nooks.delete")(function* (id: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control`update nooks set deleted_at = ${now} where id = ${id} and deleted_at is null`;
});

export const bringBackNook = Effect.fn("nooks.bringBack")(function* (
  ownerId: string,
  name: string,
) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Nook,
    execute: (name) => control`
      select ${control.literal(columns)} from nooks
      where owner_id = ${ownerId} and name = ${name} and deleted_at is not null
      order by deleted_at desc limit 1
    `,
  });

  return yield* Effect.gen(function* () {
    const found = yield* find(name.trim());

    if (Option.isNone(found)) {
      return yield* new CantNameNook({ why: `No nook called ${name} was deleted lately.` });
    }
    yield* refuseNames(found.value, new Set());
    yield* control`update nooks set deleted_at = null where id = ${found.value.id}`;

    return found.value;
  }).pipe(control.withTransaction);
});

export const keptNookIds = Effect.gen(function* () {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () => control`select id from nooks order by created_at, id`,
  });

  return (yield* find(undefined)).map(({ id }) => id);
});

export const nooksToRemove = Effect.gen(function* () {
  const control = yield* Control;
  const before = (yield* Clock.currentTimeMillis) - Duration.toMillis(deletedFor);
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Id }),
    execute: (before) => control`select id from nooks where deleted_at <= ${before}`,
  });

  return (yield* find(before)).map(({ id }) => id);
});

export const forgetNook = Effect.fn("nooks.forget")(function* (id: string) {
  const control = yield* Control;

  yield* control`delete from nooks where id = ${id}`;
});
