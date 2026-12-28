import { Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Member } from "#member/member.ts";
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

export const memberName = Effect.flatMap(Member, ({ id }) => nameOf(id));

export const memberIds = Effect.gen(function* () {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => control`select id from members order by created_at`,
  });

  return (yield* find(undefined)).map(({ id }) => id);
});
