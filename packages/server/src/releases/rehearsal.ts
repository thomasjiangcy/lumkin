import { basename, join, relative } from "node:path";

import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Console, Context, Data, Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Control } from "#control/control.ts";
import { migrations as controlMigrations } from "#control/migrations/index.ts";
import { databasesIn, rehearsing } from "#database/backups.ts";
import { copyDatabase } from "#database/copying.ts";
import { migrations as personMigrations } from "#database/migrations/index.ts";
import { countApplied } from "#database/migrator.ts";
import { databaseIn } from "#database/open.ts";
import { diskLeft, DiskSpare } from "#disk.ts";
import { Member } from "#member/member.ts";
import { migrations as nookMigrations } from "#nooks/migrations/index.ts";
import { written } from "#server-condition/condition.ts";
import { checkEvents } from "#thread/events.ts";
import { checkQueue } from "#thread/queue.ts";
import { refusing, rehearsed } from "./rehearsed.ts";
import type { WhyNotUpdated } from "./request.ts";

const current = {
  "control.db": controlMigrations,
  "lumkin.db": personMigrations,
  "nook.db": nookMigrations,
};

type Migrations = typeof current;
type Database = { readonly folder: string; readonly name: keyof Migrations };

class RehearsalFailed extends Data.TaggedError("RehearsalFailed")<{
  readonly message: string;
  readonly because?: WhyNotUpdated;
}> {}

const fileOf = ({ folder, name }: Database) => join(folder, name);

const readOnly = (database: Database) =>
  Layer.fresh(SqliteClient.layer({ filename: fileOf(database), readonly: true }));

const checkRoom = Effect.fnUntraced(function* (data: string, size: number) {
  const { free } = yield* diskLeft(data);
  const missing = size + (yield* DiskSpare) - free;

  if (missing > 0) {
    return yield* new RehearsalFailed({
      message: `This disk needs ${written(missing)} more room for the update.`,
      because: { reason: "room", missing },
    });
  }
});

const sizeOf = Effect.fnUntraced(function* (database: Database) {
  const fs = yield* FileSystem.FileSystem;
  const file = fileOf(database);
  const sizes = yield* Effect.forEach([file, `${file}-wal`], (part) =>
    fs.stat(part).pipe(
      Effect.map(({ size }) => Number(size)),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(0),
      ),
    ),
  );

  return sizes.reduce((total, size) => total + size, 0);
});

const checkSound = Effect.fnUntraced(function* ({ name }: Database) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{
    readonly integrity_check: string;
  }>`select integrity_check from pragma_integrity_check limit 1`;

  if (found?.integrity_check !== "ok") {
    return yield* new RehearsalFailed({
      message: `The copy of ${name} is damaged: ${found?.integrity_check}`,
    });
  }
});

const checkReadable = Effect.andThen(checkEvents(), checkQueue());

const change = Effect.fn("releases.changeCopies")(function* (
  data: string,
  databases: ReadonlyArray<Database>,
  migrations: Migrations,
) {
  const fs = yield* FileSystem.FileSystem;
  const place = join(data, rehearsing);
  const sizes = yield* Effect.forEach(databases, sizeOf);

  yield* checkRoom(data, 2 * sizes.reduce((total, size) => total + size, 0));
  yield* Effect.acquireRelease(fs.makeDirectory(place, { mode: 0o700 }), () =>
    Effect.orDie(fs.remove(place, { recursive: true, force: true })),
  );

  const copies = yield* Effect.forEach(databases, (database) =>
    Effect.gen(function* () {
      const copy = { ...database, folder: join(place, relative(data, database.folder)) };

      yield* fs.makeDirectory(copy.folder, { recursive: true });
      yield* Effect.tryPromise(() => copyDatabase(fileOf(database), fileOf(copy))).pipe(
        Effect.uninterruptible,
      );

      return copy;
    }),
  );

  const control = Context.get(
    yield* Layer.build(
      Layer.fresh(databaseIn(place, "control.db", migrations["control.db"], null)),
    ),
    SqlClient.SqlClient,
  );

  for (const copy of copies) {
    const { folder, name } = copy;
    const sql =
      name === "control.db"
        ? control
        : Context.get(
            yield* Layer.build(
              Layer.fresh(databaseIn(folder, name, migrations[name], null)).pipe(
                Layer.provide([
                  Layer.succeed(Control, control),
                  Layer.succeed(Member, { id: basename(folder), folder }),
                ]),
              ),
            ),
            SqlClient.SqlClient,
          );

    yield* checkSound(copy).pipe(
      Effect.andThen(name === "lumkin.db" ? checkReadable : Effect.void),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  }

  yield* checkRoom(data, 0);
}, Effect.scoped);

export const rehearseOn = Effect.fn("releases.rehearseOn")(
  function* (data: string, migrations: Migrations = current) {
    const fs = yield* FileSystem.FileSystem;

    yield* fs.remove(join(data, rehearsing), { recursive: true, force: true });
    const databases = yield* Effect.filter(yield* databasesIn(data), (database) =>
      fs.exists(fileOf(database)),
    );

    if (!databases.some(({ name }) => name === "control.db")) {
      return yield* new RehearsalFailed({ message: `There's no Lumkin data in ${data}.` });
    }
    const changing = yield* Effect.filter(databases, (database) =>
      countApplied(migrations[database.name]).pipe(
        Effect.map((applied) => applied < migrations[database.name].length),
        Effect.provide(readOnly(database)),
      ),
    );

    if (changing.length > 0) {
      yield* change(
        data,
        databases.filter(
          (database) => database.name === "control.db" || changing.includes(database),
        ),
        migrations,
      );
    }
    for (const database of databases) {
      if (database.name === "lumkin.db" && !changing.includes(database)) {
        yield* Effect.provide(checkReadable, readOnly(database));
      }
    }
    yield* Console.log(rehearsed);
  },
  refusing((error) => (error instanceof RehearsalFailed && error.because) || { reason: "data" }),
);
