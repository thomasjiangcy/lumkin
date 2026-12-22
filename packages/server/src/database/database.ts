import { Effect, Layer } from "effect";

import { Member } from "#member/member.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "./open.ts";

export const Database = Effect.map(Member, ({ folder }) =>
  databaseIn(folder, "lumkin.db", migrations),
).pipe(Layer.unwrap);
