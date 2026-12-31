import { Data, DateTime, Effect, Option, type Schema } from "effect";
import { SqlClient } from "effect/sql";

import { nameOf } from "#control/members.ts";
import type { GroupChat } from "#external/group-members.ts";
import { ownersZone } from "#settings.ts";
import { tellNookChanged } from "./changes.ts";
import { nookData, NookDatabases } from "./databases.ts";
import type { Caller, NookFunction } from "./functions.ts";
import { letsThem, type Nook, nookInGroup, NoSuchNook, usableNook } from "./nooks.ts";
import { NookFailed, NookProcesses } from "./processes.ts";
import { liveVersion, recordFailure, recordWrite } from "./versions.ts";

export const todayHere = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const local = DateTime.setZoneNamed(now, yield* ownersZone);

  return Option.match(local, {
    onNone: () => DateTime.formatIsoDateUtc(now),
    onSome: DateTime.formatIsoDate,
  });
});

type Calling = Omit<Caller, "name"> & { readonly name?: string };

export const callerCalled = (caller: Calling) =>
  caller.name === undefined
    ? Effect.map(nameOf(caller.id), (name): Caller => ({ ...caller, name: name ?? "" }))
    : Effect.succeed<Caller>({ ...caller, name: caller.name });

export class NewerVersion extends Data.TaggedError("NewerVersion") {}

export class OnlySees extends Data.TaggedError("OnlySees") {}

export const callNook = Effect.fn("nooks.call")(function* <Refused = never>(
  id: string,
  name: string,
  input: Schema.Json,
  calling: Calling,
  {
    version,
    group,
    unasked = false,
    allow = () => Effect.void,
  }: {
    readonly version?: number;
    readonly group?: GroupChat | undefined;
    readonly unasked?: boolean;
    readonly allow?: (nook: Nook, called: NookFunction) => Effect.Effect<void, Refused>;
  } = {},
) {
  const { open } = yield* NookDatabases;
  const { using } = yield* NookProcesses;

  const nook = yield* group === undefined ? usableNook(id, calling.id) : nookInGroup(id, group);
  const caller = yield* callerCalled(calling);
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
      if (called.kind === "mutation" && !letsThem(nook, "use")) {
        return yield* new OnlySees();
      }
      yield* allow(nook, called);

      const json = yield* ask({ type: "call", call: { program, called, input, caller, today } });

      if (called.kind === "mutation") {
        yield* recordWrite(name, calling.id, unasked ? "schedule" : calling.through).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orDie,
        );
      }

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
    yield* tellNookChanged(id);
  }

  return answer;
}, Effect.scoped);
