import { DateTime, Effect, Option, type Schema } from "effect";
import { SqlClient } from "effect/sql";

import { ownersZone } from "#settings.ts";
import { NookDatabases } from "./databases.ts";
import type { Caller } from "./functions.ts";
import { NoSuchNook, usableNook } from "./nooks.ts";
import { NookFailed, NookProcesses } from "./processes.ts";
import { liveVersion, recordFailure } from "./versions.ts";

const todayHere = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const local = DateTime.setZoneNamed(now, yield* ownersZone);

  return Option.match(local, {
    onNone: () => DateTime.formatIsoDateUtc(now),
    onSome: DateTime.formatIsoDate,
  });
});

export const callNook = Effect.fn("nooks.call")(function* (
  id: string,
  name: string,
  input: Schema.Json,
  caller: Caller,
) {
  const { open } = yield* NookDatabases;
  const { using } = yield* NookProcesses;

  yield* usableNook(id, caller.id);
  const today = yield* todayHere;

  return yield* using(id, (ask) =>
    Effect.gen(function* () {
      const sql = yield* open(id);
      const { seq, program, functions } = yield* liveVersion().pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orDie,
        Effect.flatMap(Effect.fromOption),
        Effect.mapError(() => new NoSuchNook()),
      );
      const called = functions.find((each) => each.name === name);

      return yield* called === undefined
        ? new NookFailed({
            message: `There's no function called ${name}. There's ${functions.map((each) => each.name).join(", ")}.`,
          })
        : ask({ type: "call", call: { program, called, input, caller, today } }).pipe(
            Effect.tapError(({ message }) =>
              recordFailure(seq, name, message).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.orDie,
              ),
            ),
          );
    }).pipe(Effect.scoped),
  );
});
