import { Data, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Member } from "#member/member.ts";
import { ownerName } from "#people.ts";
import { Control } from "./control.ts";

const Row = Schema.Struct({ id: Id });

export const operatorId = Effect.gen(function* () {
  const control = yield* Control;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Row,
    execute: () => control`select id from members where operator = 1`,
  });

  return (yield* find(undefined)).id;
});

export const isOperator = Effect.gen(function* () {
  const { id } = yield* Member;

  return (yield* operatorId) === id;
});

export const nameOf = Effect.fnUntraced(function* (memberId: string) {
  const control = yield* Control;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({ name: Schema.NullOr(Schema.String) }),
    execute: (id) => control`select name from members where id = ${id}`,
  });

  return (yield* find(memberId)).name;
});

export class NobodyCalled extends Data.TaggedError("NobodyCalled")<{
  readonly name: string;
  readonly names: ReadonlyArray<string>;
}> {
  override get message() {
    return this.names.length === 0
      ? `Lumkin doesn't know anyone called ${this.name}.`
      : `Lumkin doesn't know anyone called ${this.name}. It knows ${this.names.join(", ")}.`;
  }
}

export class SeveralCalled extends Data.TaggedError("SeveralCalled")<{ readonly name: string }> {
  override get message() {
    return `Lumkin knows more than one person called ${this.name}.`;
  }
}

export const memberCalled = Effect.fn("control.memberCalled")(function* (name: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id, name: Schema.String }),
    execute: () => control`
      select id, name from members where name is not null order by name
    `,
  });
  const named = yield* find(undefined);
  const same = (each: string) => each.trim().toLowerCase() === name.trim().toLowerCase();
  const [found, ...more] = named.filter((each) => same(each.name));

  if (found === undefined) {
    return yield* new NobodyCalled({ name, names: named.map((each) => each.name) });
  }
  return more.length > 0 ? yield* new SeveralCalled({ name }) : found.id;
});

export const memberName = Effect.flatMap(Member, ({ id }) => nameOf(id));

export const unnamed = "whoever set up this Lumkin";

export const nameMyself = Effect.gen(function* () {
  const control = yield* Control;
  const { id } = yield* Member;
  const name = yield* ownerName();

  if (name !== undefined) {
    yield* control`update members set name = ${name} where id = ${id} and name is null`;
  }
});

export const memberIds = Effect.gen(function* () {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => control`select id from members order by created_at`,
  });

  return (yield* find(undefined)).map(({ id }) => id);
});
