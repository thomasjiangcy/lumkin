import { Effect, Option } from "effect";

import type { BackupsStatus } from "@lumkin/api/connections/backups.ts";
import { Backups } from "./backups.ts";
import { troubleOf } from "./trouble.ts";

export const backupsStatus = Effect.gen(function* () {
  const { status, codeToSave } = yield* Backups;
  const now = yield* status;

  return {
    on:
      now._tag === "Off"
        ? null
        : {
            name: now.name,
            host: now.host,
            safeUpTo: now.safeUpTo,
            trouble: troubleOf(now.failure),
            damaged: now.damaged,
          },
    codeToSave: Option.getOrNull(yield* codeToSave),
  } satisfies typeof BackupsStatus.Type;
});
