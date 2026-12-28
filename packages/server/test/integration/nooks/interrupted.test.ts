import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, FileSystem, Option, Schedule } from "effect";
import { SqlClient } from "effect/sql";

import { nookData, nookFolder, NookDatabases } from "#nooks/databases.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { goBackTo, publishNook, tryNook } from "#nooks/publishing.ts";
import { liveVersion } from "#nooks/versions.ts";
import {
  asOwner,
  Publishing,
  publishingIn,
  restyled,
  seqs,
  startThings,
  withPlaces,
} from "./publishing-things.ts";
import { things } from "./sample-nook.ts";

const openData = Effect.fnUntraced(function* (id: string) {
  const file = join(yield* nookFolder(id), "data.db");

  return yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(file)),
    (database) => Effect.sync(() => database.close()),
  );
});

it.live("stays on the version it had when its tables couldn't be changed", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const data = yield* openData(id);

    data.exec("begin immediate");
    yield* Effect.flip(publishNook(id, ownerId, withPlaces(first)));
    data.exec("rollback");

    expect(yield* seqs(id)).toEqual([`${first} Made it, live`]);
    expect(yield* call("items", { done: false })).toEqual([]);
    yield* publishNook(id, ownerId, withPlaces(first));
  }).pipe(Effect.scoped, Effect.provide(Publishing)),
);

it.live("can be changed again after a change stopped halfway", () =>
  Effect.gen(function* () {
    const { id, ownerId, first, call } = yield* startThings;
    const { open } = yield* NookDatabases;
    const sql = yield* open(id);

    yield* sql`
      create trigger stop before update on versions when new.live = 1
      begin select raise(abort, 'stopped'); end
    `;
    expect(Exit.isFailure(yield* Effect.exit(publishNook(id, ownerId, withPlaces(first))))).toBe(
      true,
    );
    yield* sql`drop trigger stop`;

    expect(yield* seqs(id)).toEqual([`${first} Made it, live`]);
    yield* call("addItem", { title: "Milk" });
    const restyledSeq = yield* publishNook(id, ownerId, restyled(first));
    yield* publishNook(id, ownerId, withPlaces(restyledSeq));
    expect(yield* call("items", { done: false })).toMatchObject([{ title: "Milk", place: null }]);
  }).pipe(Effect.scoped, Effect.provide(Publishing)),
);

it.live("doesn't run a migration on data that changed while it was being checked", () =>
  Effect.gen(function* () {
    const { id, ownerId, first } = yield* startThings;
    const { using } = yield* NookProcesses;
    const trying = join(yield* nookFolder(id), `trying-${ownerId}.db`);

    rmSync(trying);
    const publishing = yield* using(yield* nookData(id), (ask) =>
      Effect.gen(function* () {
        const publishing = yield* Effect.forkDetach(
          Effect.flip(publishNook(id, ownerId, withPlaces(first))),
        );

        yield* Effect.sync(() => existsSync(trying)).pipe(
          Effect.repeat({ until: (there) => there, schedule: Schedule.spaced(10) }),
        );
        yield* ask({
          type: "migrate",
          migrations: [{ name: "0002.sql", sql: "alter table items add column shop text;" }],
        });

        return publishing;
      }),
    );

    expect(yield* Fiber.join(publishing)).toMatchObject({
      problems: [expect.stringContaining("add column shop text")],
    });
    expect(yield* seqs(id)).toEqual([`${first} Made it, live`]);
  }).pipe(Effect.provide(Publishing)),
);

it.live("keeps what's added after its data couldn't be put back", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    const { id, ownerId } = yield* Effect.gen(function* () {
      const { id, ownerId, first, call } = yield* startThings;
      const folder = yield* nookFolder(id);

      yield* publishNook(id, ownerId, withPlaces(first));
      yield* call("addItem", { title: "Milk" });
      const data = yield* openData(id);
      data.exec("begin exclusive");
      const going = yield* Effect.forkScoped(
        Effect.flip(goBackTo(id, ownerId, first, { withData: true })),
      );

      yield* Effect.sync(() => existsSync(join(folder, "data-waiting.db"))).pipe(
        Effect.repeat({ until: (there) => there, schedule: Schedule.spaced(10) }),
      );
      chmodSync(folder, 0o500);
      data.exec("rollback");
      expect(yield* Fiber.join(going)).toMatchObject({
        why: "Its data from then couldn't be put back.",
      });
      chmodSync(folder, 0o700);
      yield* call("addItem", { title: "Bread" });

      return { id, ownerId };
    }).pipe(Effect.scoped, Effect.provide(publishingIn(directory)));

    const items = yield* asOwner(id, ownerId)("items", { done: false }).pipe(
      Effect.provide(publishingIn(directory)),
    );
    expect(items).toMatchObject([{ title: "Milk", place: null }, { title: "Bread" }]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("can be changed after an update put its versions back but not its data", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const saved = join(directory, "saved.db");

    const { id, ownerId, first, folder } = yield* Effect.gen(function* () {
      const things = yield* startThings;
      const { open } = yield* NookDatabases;
      const sql = yield* open(things.id);

      yield* sql`vacuum into ${saved}`;
      yield* publishNook(things.id, things.ownerId, withPlaces(things.first));

      return { ...things, folder: yield* nookFolder(things.id) };
    }).pipe(Effect.scoped, Effect.provide(publishingIn(directory)));

    for (const name of readdirSync(folder).filter((each) => each.startsWith("nook.db"))) {
      rmSync(join(folder, name));
    }
    copyFileSync(saved, join(folder, "nook.db"));

    yield* Effect.gen(function* () {
      yield* asOwner(id, ownerId)("addItem", { title: "Milk" });
      const second = yield* publishNook(id, ownerId, restyled(first));
      yield* publishNook(id, ownerId, withPlaces(second));
      expect(yield* asOwner(id, ownerId)("items", { done: false })).toMatchObject([
        { title: "Milk", place: null },
      ]);
    }).pipe(Effect.scoped, Effect.provide(publishingIn(directory)));
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("answers while a change is copying its data", () =>
  Effect.gen(function* () {
    const { id, ownerId, call } = yield* startThings;
    const data = yield* openData(id);

    data.exec(`insert into items (title, added_on)
      with recursive n (i) as (select 1 union all select i + 1 from n where i < 60)
      select hex(randomblob(500000)), '' from n`);
    const trying = yield* Effect.forkScoped(tryNook(id, ownerId, { files: things }));

    while (trying.pollUnsafe() === undefined) {
      yield* call("setDone", { id: 1, done: true });
    }
    expect((yield* Fiber.join(trying)).problems).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(Publishing)),
);

const changing = fileURLToPath(new URL("changing-forever.ts", import.meta.url));

const killedAfter = Effect.fnUntraced(function* (
  directory: string,
  after: string,
  delay: number,
  withHelpers: boolean,
) {
  const child = spawn(process.execPath, [changing, directory], {
    stdio: ["ignore", "pipe", "inherit"],
    detached: true,
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let said = "";

  yield* Effect.callback<void>((resume) => {
    child.stdout.on("data", (text) => {
      said += text;
      if (said.includes(after)) {
        resume(Effect.void);
      }
    });
    child.once("exit", () => resume(Effect.void));
  });
  yield* Effect.sleep(delay);
  process.kill(withHelpers ? -(child.pid ?? 0) : (child.pid ?? 0), "SIGKILL");
  yield* Effect.promise(() => exited);

  return said;
});

it.live("works on the old or the new version, with nothing lost, wherever it was cut off", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const outcomes = yield* Effect.forEach(
      ["started", "published"].flatMap((after) =>
        Array.from({ length: 8 }, (_, index) => ({
          after,
          delay: index * 60,
          withHelpers: index % 2 === 0,
        })),
      ),
      Effect.fnUntraced(function* ({ after, delay, withHelpers }) {
        const directory = yield* fs.makeTempDirectoryScoped();
        const said = yield* killedAfter(directory, after, delay, withHelpers);
        const [, id = "", ownerId = ""] = /^started (\S+) (\S+)$/m.exec(said) ?? [];
        const kept = [...said.matchAll(/^kept (.+)$/gm)].map(([, title]) => title);

        return yield* Effect.gen(function* () {
          const { open } = yield* NookDatabases;
          const sql = yield* open(id);
          const live = Option.getOrThrow(
            yield* Effect.provideService(liveVersion(), SqlClient.SqlClient, sql),
          );
          const call = asOwner(id, ownerId);
          const titles = (yield* call("items", { done: false })).map(
            ({ title }: { title: string }) => title,
          );
          yield* call("addItem", { title: "After" });
          const folder = yield* nookFolder(id);
          using data = new DatabaseSync(join(folder, "data.db"));

          expect(titles).toEqual(expect.arrayContaining(kept));
          expect(withHelpers && existsSync(join(folder, "data-waiting.db"))).toBe(false);
          expect(data.prepare("pragma integrity_check").get()).toEqual({ integrity_check: "ok" });
          yield* publishNook(id, ownerId, {
            files: live.files,
            basedOn: live.seq,
            nothingToAdd: true,
            summary: "After",
            threadId: null,
          });

          return { live: live.seq, times: kept.length };
        }).pipe(Effect.scoped, Effect.provide(publishingIn(directory)));
      }),
      { concurrency: 6 },
    );

    expect(new Set(outcomes.map(({ live }) => live)).size).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
