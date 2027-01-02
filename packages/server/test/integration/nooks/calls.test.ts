import { writeFileSync } from "node:fs";
import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Clock, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { operatorId } from "#control/members.ts";
import { Database } from "#database/database.ts";
import { describe } from "#nooks/calling.ts";
import { callNook } from "#nooks/calls.ts";
import { nookFolder, NookDatabases } from "#nooks/databases.ts";
import { addNook, deleteNook } from "#nooks/nooks.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { NookChanges } from "#nooks/changes.ts";
import { addVersion, makeLive, recordWrite } from "#nooks/versions.ts";
import { guessTimeZone } from "#settings.ts";
import { inNewDataDirectory, nothing, Owner } from "../new-database.ts";

const Nooks = inNewDataDirectory(
  Layer.mergeAll(NookChanges.layer, NookDatabases.layer, NookProcesses.layer).pipe(
    Layer.provideMerge(Database),
    Layer.provideMerge(Owner),
  ),
).pipe(Layer.provideMerge(NodeFileSystem.layer));

const program = `
exports.who = query({ description: "Says who asks", input: { type: "object" } },
  (_, { caller, today }) => ({ caller, today }));
exports.fail = query({ description: "Fails", input: { type: "object" } }, () => { throw new Error("No luck."); });
`;

const greeter = Effect.gen(function* () {
  const { open } = yield* NookDatabases;
  const ownerId = yield* operatorId;
  const id = yield* addNook({
    ownerId,
    name: "Greeter",
    identifier: "greeter",
    about: "Greets",
    scene: "waving",
  });
  const sql = yield* open(id);
  const functions = yield* Effect.promise(() => describe(program));

  yield* addVersion({
    files: {},
    program,
    functions,
    page: "",
    summary: "Made it",
    threadId: null,
    memberId: ownerId,
  }).pipe(
    Effect.flatMap((seq) => makeLive(seq)),
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  return { id, ownerId, sql };
});

it.live("tells a function who asks and the day where they live", () =>
  Effect.gen(function* () {
    const { id, ownerId } = yield* greeter;
    const caller = { id: ownerId, through: "page" as const };
    const now = yield* Clock.currentTimeMillis;

    for (const zone of ["Pacific/Kiritimati", "Pacific/Niue"]) {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`delete from settings`;
      yield* guessTimeZone(zone);
      expect(JSON.parse((yield* callNook(id, "who", {}, caller)).json)).toEqual({
        caller: { ...caller, name: "" },
        today: new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now),
      });
    }
  }).pipe(Effect.provide(Nooks)),
);

it.live("says the same for a nook that isn't yours, was deleted or never was", () =>
  Effect.gen(function* () {
    const { id, ownerId } = yield* greeter;
    const refusal = (nook: string, member: string) =>
      Effect.flip(callNook(nook, "who", {}, { id: member, through: "page" }));
    const notMine = yield* refusal(id, nothing);

    expect(notMine).toMatchObject({ _tag: "NoSuchNook" });
    expect(yield* refusal(nothing, ownerId)).toEqual(notMine);
    yield* deleteNook(id);
    expect(yield* refusal(id, ownerId)).toEqual(notMine);
  }).pipe(Effect.provide(Nooks)),
);

it.live("fails without crashing when its data is damaged", () =>
  Effect.gen(function* () {
    const { id, ownerId, sql } = yield* greeter;

    writeFileSync(join(yield* nookFolder(id), "data.db"), "This isn't a database.".repeat(100));
    const failed = yield* Effect.flip(callNook(id, "who", {}, { id: ownerId, through: "page" }));
    expect(failed).toMatchObject({ _tag: "NookFailed" });
    expect(yield* sql`select function from failures`).toEqual([{ function: "who" }]);
  }).pipe(Effect.provide(Nooks)),
);

it.live("keeps what failed, so Lumkin can look at it", () =>
  Effect.gen(function* () {
    const { id, ownerId, sql } = yield* greeter;
    const caller = { id: ownerId, through: "page" as const };

    expect(yield* Effect.flip(callNook(id, "fail", {}, caller))).toMatchObject({
      message: "No luck.",
    });
    expect(yield* Effect.flip(callNook(id, "gone", {}, caller))).toMatchObject({
      message: "There's no function called gone. There's who, fail.",
    });
    expect(yield* sql`select version, function, message from failures`).toEqual([
      { version: 1, function: "fail", message: "No luck." },
      {
        version: 1,
        function: "gone",
        message: "There's no function called gone. There's who, fail.",
      },
    ]);
  }).pipe(Effect.provide(Nooks)),
);

it.live("keeps who made the latest 10,000 changes", () =>
  Effect.gen(function* () {
    const { ownerId, sql } = yield* greeter;
    const change = (called: string) =>
      recordWrite(called, ownerId, "page").pipe(Effect.provideService(SqlClient.SqlClient, sql));

    yield* change("first");
    yield* change("second");
    yield* sql`
      insert into writes (member_id, through, function, created_at)
      with recursive n (i) as (select 1 union all select i + 1 from n where i < 9998)
      select ${ownerId}, 'page', 'between', i from n
    `;
    expect(yield* sql`select count(*) as kept from writes`).toEqual([{ kept: 10_000 }]);
    yield* change("latest");

    expect(
      yield* sql`select function, count(*) as kept from writes group by function order by min(seq)`,
    ).toEqual([
      { function: "second", kept: 1 },
      { function: "between", kept: 9998 },
      { function: "latest", kept: 1 },
    ]);
  }).pipe(Effect.provide(Nooks)),
);
