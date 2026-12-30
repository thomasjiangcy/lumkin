import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { migrations as controlMigrations } from "#control/migrations/index.ts";
import { databasesIn, rehearsing } from "#database/backups.ts";
import { migrations } from "#database/migrations/index.ts";
import { databaseIn } from "#database/open.ts";
import { DiskSpare } from "#disk.ts";
import { rehearseOn } from "#releases/rehearsal.ts";
import { rehearsed } from "#releases/rehearsed.ts";
import { run } from "../../system/lumkin.ts";
import { inFile } from "../home.ts";
import { someoneIn } from "../new-database.ts";

const thread = "00000000-0000-4000-8000-000000000001";
const waiting = "00000000-0000-4000-8000-000000000002";

const dataFrom = Effect.fnUntraced(function* (when: "older" | "now") {
  const fs = yield* FileSystem.FileSystem;
  const data = yield* fs.makeTempDirectoryScoped();
  const upTo = when === "older" ? -1 : Number.POSITIVE_INFINITY;
  const control = databaseIn(data, "control.db", controlMigrations.slice(0, upTo));

  const [owner] = yield* Effect.provide(
    Effect.flatMap(
      SqlClient.SqlClient,
      (sql) => sql<{ readonly id: string }>`select id from members`,
    ),
    control,
  );
  const folder = join(data, "people", String(owner?.id));

  yield* Effect.void.pipe(
    Effect.provide(
      databaseIn(folder, "lumkin.db", migrations.slice(0, upTo)).pipe(
        Layer.provide(someoneIn(yield* fs.makeTempDirectoryScoped())),
      ),
    ),
  );
  const person = join(folder, "lumkin.db");

  return {
    data,
    person,
    say: (type: string, contents: object) =>
      inFile(person, (database) => {
        database
          .prepare("insert or ignore into threads (id, created_at) values (?, 0)")
          .run(thread);
        database
          .prepare(
            "insert into events (id, thread_id, type, data, created_at) values (?, ?, ?, ?, 0)",
          )
          .run(crypto.randomUUID(), thread, type, JSON.stringify(contents));
      }),
    wait: (kind: string, contents: object) =>
      inFile(person, (database) => {
        database
          .prepare("insert or ignore into threads (id, created_at) values (?, 0)")
          .run(thread);
        database
          .prepare(
            "insert into queue (id, thread_id, kind, data, created_at) values (?, ?, ?, ?, 0)",
          )
          .run(waiting, thread, kind, JSON.stringify(contents));
      }),
    applied: Effect.flatMap(databasesIn(data), (databases) =>
      Effect.forEach(databases, ({ folder, name }) =>
        inFile(
          join(folder, name),
          (database) => database.prepare("select count(*) as n from migrations").get()?.["n"],
        ),
      ),
    ),
  };
});

const live = <A, E>(
  name: string,
  test: Effect.Effect<A, E, Effect.Services<ReturnType<typeof dataFrom>>>,
) => it.live(name, () => test.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));

live(
  "changes a copy of an older Lumkin's data, and leaves the data itself as it was",
  Effect.gen(function* () {
    const { applied, data } = yield* dataFrom("older");

    expect(yield* run(["rehearse", data])).toMatchObject({
      code: 0,
      stdout: `${rehearsed}\n`,
      stderr: expect.stringMatching(/Applied migrations[^]*Applied migrations/),
    });
    expect(yield* applied).toEqual([controlMigrations.length - 1, migrations.length - 1]);
    const left = readdirSync(data, { recursive: true, encoding: "utf8" });

    expect(left.filter((path) => !path.startsWith("people")).toSorted()).toEqual([
      "control.db",
      ...(process.platform === "linux" ? ["runtime", "runtime/sealed"] : []),
    ]);
  }),
);

live(
  "doesn't say it works when there's no data to try it on",
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const empty = yield* fs.makeTempDirectoryScoped();

    expect(yield* run(["rehearse", empty])).toMatchObject({
      code: 1,
      stdout: 'This release can\'t run here: {"reason":"data"}\n',
      stderr: expect.stringContaining(`There's no Lumkin data in ${empty}`),
    });
  }),
);

for (const when of ["older", "now"] as const) {
  live(
    `says which event the release can't read, in data from ${when}`,
    Effect.gen(function* () {
      const { data, say } = yield* dataFrom(when);

      yield* say("run-failed", { something: "else" });

      expect(yield* run(["rehearse", data])).toMatchObject({
        code: 1,
        stderr: expect.stringContaining('Event 1, a "run-failed", can\'t be read'),
      });
      expect(existsSync(join(data, rehearsing))).toBe(false);
    }),
  );
}

live(
  "says what's waiting that the release can't read",
  Effect.gen(function* () {
    const { data, wait } = yield* dataFrom("now");

    yield* wait("notice", { something: "else" });

    expect(yield* run(["rehearse", data])).toMatchObject({
      code: 1,
      stderr: expect.stringContaining(`${waiting}, a "notice" waiting in the queue, can't be read`),
    });
  }),
);

live(
  "copies nothing without room for it, and needs none when nothing changes",
  Effect.gen(function* () {
    const older = yield* dataFrom("older");
    const now = yield* dataFrom("now");
    const full = Effect.provideService(DiskSpare, 1e18);

    yield* older.say("run-failed", { unreadable: "so copying first would say this instead" });

    expect(yield* Effect.flip(full(rehearseOn(older.data)))).toMatchObject({
      because: { reason: "room", missing: expect.any(Number) },
      message: expect.stringMatching(/^This disk needs \d+(\.\d)? GB more room for the update\.$/),
    });
    expect(existsSync(join(older.data, rehearsing))).toBe(false);
    mkdirSync(join(now.data, rehearsing));
    expect(yield* Effect.exit(full(rehearseOn(now.data)))).toEqual(Exit.void);
    expect(existsSync(join(now.data, rehearsing))).toBe(false);
  }),
);

const writes = `
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(process.argv[1], { timeout: 5000 });
  setInterval(() => database.exec("insert into control_scribbles values (randomblob(10))"), 5);
  process.send("writing");
`;

live(
  "finishes while Lumkin keeps writing, and clears up when it's stopped halfway",
  Effect.gen(function* () {
    const { data } = yield* dataFrom("older");
    const control = join(data, "control.db");

    yield* inFile(control, (database) =>
      database.exec(`
        create table control_scribbles (words blob) strict;
        with recursive n(i) as (select 1 union all select i + 1 from n where i < 40000)
        insert into control_scribbles select randomblob(1000) from n;
      `),
    );
    const writer = yield* Effect.acquireRelease(
      Effect.sync(() => fork("--eval", [writes, control], { execArgv: [] })),
      (child) => Effect.sync(() => child.kill("SIGKILL")),
    );
    yield* Effect.promise(() => once(writer, "message"));

    yield* rehearseOn(data).pipe(Effect.timeout("20 seconds"));

    const stopped = yield* Effect.forkChild(rehearseOn(data));
    while (!existsSync(join(data, rehearsing))) {
      yield* Effect.sleep("1 millis");
    }
    yield* Fiber.interrupt(stopped);
    expect(existsSync(join(data, rehearsing))).toBe(false);
  }),
);
