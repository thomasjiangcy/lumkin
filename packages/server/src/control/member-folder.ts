import { join } from "node:path";

import { Context, Effect, Layer, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { dataDirectory } from "#data-directory.ts";
import { Control } from "./control.ts";

const Member = Schema.Struct({ id: Id });

export const ownerMember = Effect.gen(function* () {
  const control = yield* Control;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Member,
    execute: () => control`select id from members where owner = 1`,
  });

  return (yield* find(undefined)).id;
});

export class MemberFolder extends Context.Service<MemberFolder, string>()("lumkin/MemberFolder") {
  static readonly layerOwner = Layer.effect(
    MemberFolder,
    Effect.gen(function* () {
      return join(yield* dataDirectory, "people", yield* ownerMember);
    }),
  );
}
