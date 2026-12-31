import { randomUUID } from "node:crypto";

import { Clock, Data, Duration, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { accountsOf } from "#control/linked.ts";
import { type GroupChat, GroupMembers } from "#external/group-members.ts";
import { Member } from "#member/member.ts";

export const deletedFor = Duration.days(30);

export const Level = Schema.Literals(["see", "use", "change"]);
export type Level = typeof Level.Type;

const Nook = Schema.Struct({
  id: Id,
  ownerId: Id,
  owner: Schema.NullOr(Schema.String),
  level: Schema.Literals(["own", ...Level.literals]),
  isShared: Schema.BooleanFromBit,
  name: Schema.String,
  identifier: Schema.String,
  about: Schema.String,
  scene: Schema.String,
  keepUpdated: Schema.String,
  changedAt: Schema.NullOr(Schema.Int),
});

export type Nook = typeof Nook.Type;

export class CantNameNook extends Data.TaggedError("CantNameNook")<{ readonly why: string }> {}

const columns = `nooks.id, owner_id as ownerId, owners.name as owner,
  exists (select 1 from nook_access as any_access where any_access.nook_id = nooks.id
    union all select 1 from nook_groups as any_group where any_group.nook_id = nooks.id) as isShared,
  nooks.name, identifier, about, scene, keep_updated as keepUpdated, changed_at as changedAt`;

export const reserved: ReadonlySet<string> = new Set(
  `email documents docs console await break case catch class const continue debugger default delete do else
  enum export extends false finally for function if implements import in instanceof interface let new
  null package private protected public return static super switch this throw true try typeof
  undefined var void while with yield`.split(/\s+/),
);

const GroupGrant = Schema.Struct({
  nookId: Id,
  provider: Schema.String,
  externalId: Schema.String,
  level: Level,
});

const stronger = (one: Level, other: Level) =>
  Level.literals.indexOf(one) > Level.literals.indexOf(other) ? one : other;

const throughGroups = Effect.fnUntraced(function* (memberId: string) {
  const control = yield* Control;
  const members = yield* GroupMembers;
  const accounts = yield* accountsOf(memberId);
  const find = SqlSchema.findAll({
    Request: Id,
    Result: GroupGrant,
    execute: (id) => control`
      select nook_id as nookId, provider, external_id as externalId, level from nook_groups
      join nooks on nooks.id = nook_id and deleted_at is null and owner_id <> ${id}
      join linked_groups using (provider, external_id)
      where linked_groups.member_id = owner_id
    `,
  });
  const grants = accounts.length === 0 ? [] : yield* find(memberId);
  const inIt = yield* Effect.filter(
    grants,
    (grant) =>
      Effect.map(
        Effect.forEach(
          accounts.filter(({ provider }) => provider === grant.provider),
          ({ externalId }) => members.has(grant, externalId),
          { concurrency: "unbounded" },
        ),
        (present) => present.includes(true),
      ),
    { concurrency: "unbounded" },
  );
  const levels = new Map<string, Level>();

  for (const { nookId, level } of inIt) {
    levels.set(nookId, stronger(level, levels.get(nookId) ?? level));
  }
  return levels;
});

export const nooksInGroup = Effect.fn("nooks.inGroup")(function* (group: GroupChat) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Struct({ provider: Schema.String, externalId: Schema.String }),
    Result: Nook,
    execute: ({ provider, externalId }) => control`
      select ${control.literal(columns)}, nook_groups.level from nook_groups
      join nooks on nooks.id = nook_id and deleted_at is null
      join members as owners on owners.id = owner_id
      join linked_groups using (provider, external_id)
      where provider = ${provider} and external_id = ${externalId}
        and linked_groups.member_id = owner_id
      order by nooks.created_at, nooks.id
    `,
  });

  return yield* find(group);
});

export const groupOpening = Effect.fn("nooks.groupOpening")(function* (
  id: string,
  { provider, externalId: account }: GroupChat,
) {
  const control = yield* Control;
  const members = yield* GroupMembers;
  const find = SqlSchema.findAll({
    Request: Schema.Struct({ id: Schema.String, provider: Schema.String }),
    Result: Schema.Struct({ ...GroupGrant.fields, ownerId: Id }),
    execute: ({ id, provider }) => control`
      select nook_id as nookId, provider, external_id as externalId, level, owner_id as ownerId
      from nook_groups join nooks on nooks.id = nook_id and deleted_at is null
      join linked_groups using (provider, external_id)
      where nook_id = ${id} and provider = ${provider} and linked_groups.member_id = owner_id
    `,
  });
  const inIt = yield* Effect.filter(
    yield* find({ id, provider }),
    (group) => members.has(group, account),
    { concurrency: "unbounded" },
  );

  return Option.fromUndefinedOr(
    inIt.find(({ level }) => inIt.every((other) => stronger(level, other.level) === level)),
  );
});

const nooksOpenToWhere = Effect.fnUntraced(function* (
  memberId: string,
  { deletedSince }: { readonly deletedSince: number | null },
) {
  const control = yield* Control;
  const levels = yield* throughGroups(memberId);
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ ...Nook.fields, level: Schema.NullOr(Level) }),
    execute: (id) => control`
      select ${control.literal(columns)}, nook_access.level from nooks
      join members as owners on owners.id = owner_id
      left join nook_access on nook_access.nook_id = nooks.id and nook_access.member_id = ${id}
      where (owner_id = ${id} or nook_access.level is not null
          or ${control.in("nooks.id", [...levels.keys()])})
        and ${deletedSince === null ? control`deleted_at is null` : control`deleted_at > ${deletedSince}`}
      order by owner_id = ${id} desc, deleted_at desc, nooks.created_at, nooks.id
    `,
  });

  return (yield* find(memberId)).flatMap((nook): ReadonlyArray<Nook> => {
    if (nook.ownerId === memberId) {
      return [{ ...nook, level: "own" }];
    }
    const direct = nook.level;
    const shared = levels.get(nook.id);
    const level =
      direct === null || shared === undefined ? (direct ?? shared) : stronger(direct, shared);

    return level === undefined ? [] : [{ ...nook, level }];
  });
});

export const nooksOpenTo = Effect.fn("nooks.openTo")(function* (memberId: string) {
  return yield* nooksOpenToWhere(memberId, { deletedSince: null });
});

const own = (nooks: ReadonlyArray<Nook>) => nooks.filter(({ level }) => level === "own");

export const nooksOf = (ownerId: string) => Effect.map(nooksOpenTo(ownerId), own);

export class NoSuchNook extends Data.TaggedError("NoSuchNook") {}

const allows = {
  see: ["see", "use", "change", "own"],
  use: ["use", "change", "own"],
  change: ["change", "own"],
} satisfies Record<Level, ReadonlyArray<Nook["level"]>>;

export const letsThem = ({ level }: Pick<Nook, "level">, wanted: Level) =>
  allows[wanted].some((each) => each === level);

export const usableNook = Effect.fn("nooks.usable")(function* (
  id: string,
  memberId: string,
  wanted: Level = "see",
) {
  const found = (yield* nooksOpenTo(memberId)).find((nook) => nook.id === id);

  return found !== undefined && letsThem(found, wanted) ? found : yield* new NoSuchNook();
});

export const nookInGroup = Effect.fn("nooks.usableInGroup")(function* (
  id: string,
  group: GroupChat,
) {
  const found = (yield* nooksInGroup(group)).find((nook) => nook.id === id);

  return found ?? (yield* new NoSuchNook());
});

const isCalled = (name: string) => {
  const wanted = name.trim().toLowerCase();

  return (nook: Nook) => nook.name.toLowerCase() === wanted;
};

export const ownersNookName = ({ level, owner, name }: Pick<Nook, "level" | "owner" | "name">) =>
  level === "own" ? name : `${owner ?? "Someone"}'s ${name}`;

export const nooksNamed = Effect.fn("nooks.named")(function* (memberId: string, name: string) {
  const nooks = yield* nooksOpenTo(memberId);
  const called = nooks.filter(isCalled(name));
  const mine = own(called);

  if (mine.length > 0) {
    return mine;
  }
  return called.length > 0
    ? called
    : nooks.filter((nook) => isCalled(name)({ ...nook, name: ownersNookName(nook) }));
});

type Names = Pick<Nook, "name" | "identifier">;

const refuseName = Effect.fnUntraced(function* (others: ReadonlyArray<Nook>, name: string) {
  if (name.trim() === "") {
    return yield* new CantNameNook({ why: "A nook needs a name." });
  }
  const same = others.find(isCalled(name));

  if (same !== undefined) {
    return yield* new CantNameNook({ why: `There's already a nook called ${same.name}.` });
  }
});

const refuseNames = Effect.fnUntraced(function* (
  ownerId: string,
  { name, identifier }: Names,
  taken: ReadonlySet<string>,
) {
  const others = yield* nooksOf(ownerId);

  yield* refuseName(others, name);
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
  const same = others.find((nook) => nook.identifier === identifier);

  if (same !== undefined) {
    return yield* new CantNameNook({
      why: `The nook ${same.name} already uses the identifier "${identifier}". Pick another.`,
    });
  }
});

export const addNook = Effect.fn("nooks.add")(function* (
  nook: Pick<Nook, "ownerId" | "name" | "identifier" | "about" | "scene">,
  taken: ReadonlySet<string> = new Set(),
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const id = randomUUID();

  yield* refuseNames(nook.ownerId, nook, taken).pipe(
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

  yield* control`
    update nooks set deleted_at = ${now}, keep_updated = ''
    where id = ${id} and deleted_at is null
  `.pipe(
    Effect.andThen(control`delete from nook_access where nook_id = ${id}`),
    Effect.andThen(control`delete from nook_groups where nook_id = ${id}`),
    control.withTransaction,
  );
});

export const updateNook = Effect.fn("nooks.update")(function* (
  { id, ownerId }: Pick<Nook, "id" | "ownerId">,
  {
    name,
    about,
    scene,
    keepUpdated,
  }: Partial<Pick<Nook, "name" | "about" | "scene" | "keepUpdated">>,
) {
  const control = yield* Control;

  yield* Effect.gen(function* () {
    if (name !== undefined) {
      yield* refuseName(
        (yield* nooksOf(ownerId)).filter((nook) => nook.id !== id),
        name,
      );
    }
    yield* control`update nooks set ${control.update({
      ...(name === undefined ? {} : { name: name.trim() }),
      ...(about === undefined ? {} : { about }),
      ...(scene === undefined ? {} : { scene }),
      ...(keepUpdated === undefined ? {} : { keep_updated: keepUpdated }),
    })} where id = ${id}`;
  }).pipe(control.withTransaction);
});

export const namesOfNooks = Effect.fn("nooks.names")(function* (ids: ReadonlyArray<string>) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Schema.Struct({ id: Id, name: Schema.String }),
    execute: (ids) => control`select id, name from nooks where ${control.in("id", ids)}`,
  });

  return new Map(
    ids.length === 0 ? [] : (yield* find(ids)).map(({ id, name }) => [id, name] as const),
  );
});

const oldestKept = Effect.map(
  Clock.currentTimeMillis,
  (now) => now - Duration.toMillis(deletedFor),
);

export const deletedNooksOf = Effect.fn("nooks.deletedOf")(function* (ownerId: string) {
  return own(yield* nooksOpenToWhere(ownerId, { deletedSince: yield* oldestKept }));
});

export const bringBackNook = Effect.fn("nooks.bringBack")(function* (
  { id, ownerId, name, identifier }: Nook,
  taken: ReadonlySet<string>,
  renamed: Partial<Names> = {},
) {
  const control = yield* Control;
  const names = { name, identifier, ...renamed };

  yield* Effect.gen(function* () {
    if (!(yield* deletedNooksOf(ownerId)).some((nook) => nook.id === id)) {
      return yield* new CantNameNook({ why: `${name} can't be brought back anymore.` });
    }
    yield* refuseNames(ownerId, names, taken);
    yield* control`
      update nooks set deleted_at = null, name = ${names.name.trim()}, identifier = ${names.identifier}
      where id = ${id}
    `;
  }).pipe(control.withTransaction);
});

export const keepsNooks = Effect.gen(function* () {
  const nooks = yield* nooksOf((yield* Member).id);

  return nooks.some(({ changedAt, keepUpdated }) => changedAt !== null && keepUpdated !== "");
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
  const kept = yield* oldestKept;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Id }),
    execute: (kept) => control`
      select id from nooks
      where deleted_at <= ${kept} or (changed_at is null and created_at <= ${kept})
    `,
  });

  return (yield* find(kept)).map(({ id }) => id);
});

export const forgetNook = Effect.fn("nooks.forget")(function* (id: string) {
  const control = yield* Control;

  yield* control`delete from nook_access where nook_id = ${id}`.pipe(
    Effect.andThen(control`delete from nook_groups where nook_id = ${id}`),
    Effect.andThen(control`delete from nooks where id = ${id}`),
    control.withTransaction,
  );
});
