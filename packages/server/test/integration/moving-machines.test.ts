import { randomUUID } from "node:crypto";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { machines } from "#control/migrations/0008-machines.ts";
import { migrations as controlMigrations } from "#control/migrations/index.ts";
import { machinesInControl } from "#database/migrations/0025-machines-in-control.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "#database/open.ts";
import { answer, newKey } from "#machines/keys.ts";
import { Member } from "#member/member.ts";
import { freePort } from "../system/lumkin.ts";
import {
  type Home,
  inControl,
  inControlFile,
  inDatabase,
  type Person,
  second,
  whileRunning,
} from "./home.ts";
import { greetAt } from "./machine-client.ts";
import { someoneIn } from "./new-database.ts";

const inOldControl = <A, E>(home: Home, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.provide(
    effect,
    databaseIn(
      home.root,
      "control.db",
      controlMigrations.slice(0, controlMigrations.indexOf(machines)),
    ),
  );

const oldDatabaseOf = ({ folder }: Person) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const elsewhere = yield* fs.makeTempDirectoryScoped();

    return databaseIn(
      folder,
      "lumkin.db",
      migrations.slice(0, migrations.indexOf(machinesInControl)),
    ).pipe(Layer.provide(someoneIn(elsewhere)));
  }).pipe(Layer.unwrap);

const add = (home: Home, person: Person, key: string, removedAt: number | null = null) =>
  Effect.gen(function* () {
    const { publicKey } = answer(key, home.url, "");
    const machine = {
      id: randomUUID(),
      name: "laptop",
      public_key: Uint8Array.from(Buffer.from(publicKey, "base64url")),
      os: "linux",
      os_version: "Debian 13",
      arch: "x64",
      version: "0.31.0",
      setup: JSON.stringify({ runs: [], snapshots: [] }),
      setup_at: 4,
      last_seen_at: 5,
      removed_at: removedAt,
      created_at: 1,
    };

    yield* Effect.flatMap(
      SqlClient.SqlClient,
      (sql) => sql`insert into machines ${sql.insert(machine)}`,
    ).pipe(Effect.provide(oldDatabaseOf(person)));
    yield* inOldControl(
      home,
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql`insert into machine_keys ${sql.insert({
            public_key: machine.public_key,
            member_id: person.id,
            created_at: 1,
          })}`,
      ),
    );

    return { ...machine, member_id: person.id };
  });

it.live("moves everyone's machines from an older Lumkin, even if it stopped halfway before", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const home: Home = { root, url: `http://localhost:${yield* freePort}` };
    const operator = yield* inOldControl(
      home,
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql<{ readonly id: string }>`select id from members`,
      ),
    );
    const personWith = (id: string): Person => ({ id, word: id, folder: join(root, "people", id) });
    const [ana, ben] = [personWith(String(operator[0]?.id)), personWith(second)];
    const [hers, removed, his] = [newKey(), newKey(), newKey()];

    yield* inOldControl(
      home,
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`insert into members (id, created_at) values (${ben.id}, 0)`,
      ),
    );
    const before = [
      yield* add(home, ana, hers),
      yield* add(home, ana, removed, 3),
      yield* add(home, ben, his),
    ];

    yield* inControl(
      home,
      (machinesInControl.copyFirst ?? Effect.die("Nothing is copied")).pipe(
        Effect.provideService(Member, ana),
        Effect.provide(oldDatabaseOf(ana)),
        Effect.provideService(FileSystem.FileSystem, fs),
      ),
    );

    const now = inControlFile(home, (database) => database.prepare("select * from machines").all());
    const greet = (key: string) =>
      Effect.map(
        greetAt(home.url.replace("http", "ws"), key, {}, home.url),
        ({ admission }) => admission,
      );
    const inOrder = <A extends { readonly id?: unknown }>(rows: ReadonlyArray<A>) =>
      rows
        .map((row) => ({ ...row }))
        .toSorted((one, other) => String(one.id).localeCompare(String(other.id)));

    expect(yield* now).toHaveLength(2);
    yield* whileRunning(
      home,
      Effect.gen(function* () {
        expect(inOrder(yield* now)).toEqual(
          inOrder(before.map((machine) => ({ ...machine, shared_at: null }))),
        );
        for (const person of [ana, ben]) {
          expect(
            yield* inDatabase(person, (database) =>
              database.prepare("select 1 from sqlite_schema where tbl_name = 'machines'").all(),
            ),
          ).toEqual([]);
        }

        const welcome = { type: "welcome", name: "laptop" };
        expect(yield* greet(hers)).toEqual(welcome);
        expect(yield* greet(his)).toEqual(welcome);
        expect(yield* greet(removed)).toEqual({ type: "refused", reason: "removed" });
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide([NodeServices.layer, NodeSocket.layerWebSocketConstructor]),
  ),
);
