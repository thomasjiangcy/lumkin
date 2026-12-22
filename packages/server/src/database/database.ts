import { Effect, Layer } from "effect";

import { MemberFolder } from "#control/member-folder.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "./open.ts";

export const Database = Effect.map(MemberFolder, (folder) =>
  databaseIn(folder, "lumkin.db", migrations),
).pipe(Layer.unwrap);
