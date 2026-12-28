import { Data, DateTime, Effect, Option, type Schema } from "effect";
import { SqlClient } from "effect/sql";

import { ownersZone } from "#settings.ts";
import { Updates } from "#updates.ts";
import { nookData, NookDatabases } from "./databases.ts";
import type { Caller, NookFunction } from "./functions.ts";
import { type Nook, NoSuchNook, usableNook } from "./nooks.ts";
import { NookFailed, NookProcesses } from "./processes.ts";
import { liveVersion, recordFailure } from "./versions.ts";

export const todayHere = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const local = DateTime.setZoneNamed(now, yield* ownersZone);

  return Option.match(local, {
    onNone: () => DateTime.formatIsoDateUtc(now),
    onSome: DateTime.formatIsoDate,
  });
});

export class NewerVersion extends Data.TaggedError("NewerVersion") {}

export const callNook = Effect.fn("nooks.call")(function* <Refused = never>(
  id: string,
  name: string,
  input: Schema.Json,
  caller: Caller,
  {
    version,
    allow = () => Effect.void,
  }: {
    readonly version?: number;
    readonly allow?: (nook: Nook, called: NookFunction) => Effect.Effect<void, Refused>;
  } = {},
) {
  const { open } = yield* NookDatabases;
  const { using } = yield* NookProcesses;
  const { send } = yield* Updates;

  const nook = yield* usableNook(id, caller.id);
  const today = yield* todayHere;

  const sql = yield* open(id);

  const answer = yield* using(yield* nookData(id), (ask) =>
    Effect.gen(function* () {
      const { seq, program, functions } = yield* liveVersion().pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orDie,
        Effect.flatMap(Effect.fromOption),
        Effect.mapError(() => new NoSuchNook()),
      );
      if (version !== undefined && version !== seq) {
        return yield* new NewerVersion();
      }
      const called = functions.find((each) => each.name === name);

      if (called === undefined) {
        const names = functions.map((each) => each.name).join(", ");

        return yield* new NookFailed({
          message: `There's no function called ${name}. There's ${names}.`,
        });
      }
      yield* allow(nook, called);

      const json = yield* ask({ type: "call", call: { program, called, input, caller, today } });

      return { json, changed: called.kind === "mutation" };
    }),
  ).pipe(
    Effect.tapError((error) =>
      error instanceof NookFailed
        ? recordFailure(name, error.message).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orDie,
          )
        : Effect.void,
    ),
  );
  if (answer.changed) {
    yield* send({ type: "nook-changed", nookId: id });
  }

  return answer;
}, Effect.scoped);
