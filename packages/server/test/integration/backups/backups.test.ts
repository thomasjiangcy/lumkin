import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { useSqliteAuthState, WAProto } from "baileys";
import { Clock, ConfigProvider, Effect, FileSystem, Layer, Option, Redacted } from "effect";

import { Backups } from "#backups/backups.ts";
import { Restic } from "#backups/restic.ts";
import { lumkinWith } from "#cli/serve.ts";
import { Control } from "#control/control.ts";
import type { Bucket } from "#files/s3.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { sentIn } from "#whatsapp/sent.ts";
import { startBreakableObjectStore, startObjectStore } from "../files/object-store.ts";
import { eventually, inFile, newHome, using, whileRunning } from "../home.ts";
import { joinBlocks, restic, resticIn, restoreInto, snapshotsIn } from "./restoring.ts";

const backupsIn = (folder: string) =>
  Layer.fresh(
    Layer.mergeAll(
      Backups.layer.pipe(Layer.provide(Restic.layerAt(restic))),
      LocalSecrets.shared,
    ).pipe(
      Layer.provideMerge(Control.layer),
      Layer.provide(
        ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }), {
          asPrimary: true,
        }),
      ),
    ),
  );

const newFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return realpathSync(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(NodeServices.layer));

const asking = Effect.fnUntraced(function* (address: string, bucket: Bucket) {
  const { get } = yield* SecretStore;
  const saved = JSON.parse(Redacted.value(Option.getOrThrow(yield* get("backup"))));

  return resticIn(address, bucket, saved.password, yield* newFolder);
});

const packsIn = (folder: string) =>
  readdirSync(join(folder, "lumkin-backup/data"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

const sizeOf = (files: ReadonlyArray<string>) =>
  files.reduce((sum, file) => sum + statSync(file).size, 0);

const sessionIn = (folder: string) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      useSqliteAuthState({ dbPath: join(folder, "session.db"), driver: "node:sqlite" }),
    ),
    ({ close }) => Effect.sync(close),
  );

const tidyAgain = (data: string) => {
  const file = join(data, "bucket-backup/progress.json");

  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), tidiedAt: null }),
  );
};

const fill = (file: string, rows: number) =>
  inFile(file, (database) => {
    database.exec("create table if not exists things (id integer primary key, words blob)");
    database
      .prepare(
        `with recursive n(i) as (select 1 union all select i + 1 from n where i < ?)
         insert into things (words) select randomblob(1000) from n`,
      )
      .run(rows);
  });

it.live("backs up everything by itself once it's on, and all of it comes back", () =>
  Effect.gen(function* () {
    const { bucket, address } = yield* startObjectStore;
    const { home, people } = yield* newHome;
    const [her, him] = people;
    const root = realpathSync(home.root);
    const ask = yield* Effect.gen(function* () {
      yield* (yield* Backups).turnOn(bucket);

      return yield* asking(address, bucket);
    }).pipe(Effect.provide(backupsIn(root)));
    const written = "words in a file\n";

    mkdirSync(join(her.folder, "workspace/trip"), { recursive: true });
    writeFileSync(join(her.folder, "workspace/trip/plan.txt"), written);
    mkdirSync(join(root, "runtime"), { recursive: true });
    writeFileSync(join(root, "runtime/large"), "downloaded again");

    const { hash } = yield* whileRunning(
      home,
      Effect.gen(function* () {
        const page = yield* using(home, her);
        const { hash } = yield* page.upload("the signed lease");

        yield* (yield* using(home, him)).upload("his own file");
        yield* eventually(
          Effect.try(() => expect(snapshotsIn(ask).length).toBeGreaterThanOrEqual(1)),
        );

        return { hash };
      }),
      lumkinWith({ restic: Restic.layerAt(restic) }),
    );

    yield* Effect.gen(function* () {
      yield* (yield* Backups).backUp;
    }).pipe(Effect.provide(backupsIn(root)));
    const back = yield* newFolder;

    restoreInto(back, ask);
    const kept = join("people", her.id);

    expect(readFileSync(join(back, kept, "workspace/trip/plan.txt"), "utf8")).toBe(written);
    expect(readFileSync(join(back, kept, "files", hash.slice(0, 2), hash), "utf8")).toBe(
      "the signed lease",
    );
    for (const key of ["secret.key", join(kept, "secret.key")]) {
      expect(existsSync(join(back, key))).toBe(existsSync(join(root, key)));
    }
    expect(readdirSync(back)).not.toContain("runtime");
    expect(readdirSync(back)).not.toContain("bucket-backup");
    expect(readdirSync(back).filter((name) => name.startsWith("control.db"))).toEqual([]);

    for (const name of [
      "control.db",
      join(kept, "lumkin.db"),
      join("people", him.id, "lumkin.db"),
    ]) {
      const joined = join(back, "joined.db");

      joinBlocks(join(back, "database-blocks", name), joined);
      const dump = (file: string) =>
        inFile(file, (database) => ({
          sound: database.prepare("pragma integrity_check").get(),
          schema: database.prepare("select name, sql from sqlite_schema order by name").all(),
          rows: database
            .prepare(
              "select name from sqlite_schema where type = 'table' and sql not like '%virtual%'",
            )
            .all()
            .map(({ name }) =>
              database.prepare(`select count(*) as n from "${String(name)}"`).get(),
            ),
        }));
      const now = yield* dump(join(root, name));

      expect(now.sound).toEqual({ integrity_check: "ok" });
      expect(yield* dump(joined)).toEqual(now);
      for (const end of ["", "-wal", "-shm"]) {
        rmSync(`${joined}${end}`, { force: true });
      }
    }
  }).pipe(Effect.scoped),
);

it.live("brings back a WhatsApp number that was in use while it was copied", () =>
  Effect.gen(function* () {
    const { bucket, address } = yield* startObjectStore;
    const data = yield* newFolder;
    const kept = "whatsapp/family";
    const folder = join(data, kept);
    const content = { conversation: "Dentist at eleven." };

    mkdirSync(folder, { recursive: true });
    const session = yield* sessionIn(folder);
    const sent = yield* sentIn(folder, WAProto);

    yield* Effect.promise(() => session.saveCreds());
    yield* sent.keep("first", content);
    const back = yield* Effect.gen(function* () {
      const { turnOn, backUp } = yield* Backups;

      yield* turnOn(bucket);
      yield* backUp;
      const back = yield* newFolder;

      restoreInto(back, yield* asking(address, bucket));

      return back;
    }).pipe(Effect.provide(backupsIn(data)));
    const again = yield* newFolder;

    expect(readdirSync(join(back, kept))).toEqual([]);
    for (const name of ["session.db", "sent.db"]) {
      joinBlocks(join(back, "database-blocks", kept, name), join(again, name));
    }
    expect((yield* sessionIn(again)).state.creds).toEqual(session.state.creds);
    expect(yield* (yield* sentIn(again, WAProto)).find("first")).toMatchObject(content);
  }).pipe(Effect.scoped),
);

it.live("sends only what changed, and keeps no copy when nothing did", () =>
  Effect.gen(function* () {
    const { bucket, address, folder } = yield* startObjectStore;
    const data = yield* newFolder;
    const person = join(data, "people/her");
    const file = join(person, "lumkin.db");

    mkdirSync(person, { recursive: true });
    yield* fill(file, 5000);

    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;

      expect(yield* status).toEqual({ _tag: "Off" });
      yield* turnOn(bucket);
      const before = yield* Clock.currentTimeMillis;

      yield* backUp;
      const first = yield* status;

      expect(first).toMatchObject({
        _tag: "On",
        name: "family",
        host: new URL(address).host,
        failure: null,
        unread: [],
        damaged: false,
      });
      const safeUpTo = first._tag === "On" ? (first.safeUpTo ?? 0) : 0;

      expect(safeUpTo).toBeGreaterThanOrEqual(before);
      const ask = yield* asking(address, bucket);
      const whole = sizeOf(packsIn(folder));

      expect(whole).toBeGreaterThan(5_000_000);
      expect(snapshotsIn(ask)).toHaveLength(1);
      yield* backUp;
      expect(snapshotsIn(ask)).toHaveLength(1);
      expect(yield* status).toMatchObject({ failure: null });

      yield* inFile(file, (database) =>
        database.exec("update things set words = randomblob(1000) where id = 2500"),
      );
      yield* backUp;
      expect(snapshotsIn(ask)).toHaveLength(2);
      expect(sizeOf(packsIn(folder)) - whole).toBeLessThan(200_000);
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("says what's safe while the bucket is down, and catches up after", () =>
  Effect.gen(function* () {
    const { bucket, address, breaks } = yield* startBreakableObjectStore;
    const data = yield* newFolder;

    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;

      yield* turnOn({ ...bucket, url: `${address}/family` });
      yield* backUp;
      const safe = yield* status;

      breaks.when = () => true;
      expect(yield* Effect.flip(backUp)).toMatchObject({ _tag: "BucketRefused", status: 503 });
      expect(yield* status).toMatchObject({ ...safe, failure: { _tag: "BucketRefused" } });

      breaks.when = () => false;
      yield* backUp;
      const after = yield* status;

      expect(after).toMatchObject({ failure: null });
      expect(after._tag === "On" && safe._tag === "On" && after.safeUpTo! > safe.safeUpTo!).toBe(
        true,
      );
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("carries on when the connection drops partway through", () =>
  Effect.gen(function* () {
    const { bucket, address, folder, breaks } = yield* startBreakableObjectStore;
    const data = yield* newFolder;
    const large = randomBytes(80_000_000);

    writeFileSync(join(data, "large.bin"), large);
    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;
      let uploads = 0;
      let refused = 0;

      breaks.when = ({ method, path }) => {
        const isUpload = method === "PUT" && path.includes("/data/");

        uploads += isUpload ? 1 : 0;
        const breaking = isUpload && uploads > 1 && refused < 6;

        refused += breaking ? 1 : 0;

        return breaking;
      };
      yield* turnOn({ ...bucket, url: `${address}/family` });
      yield* backUp;
      expect(refused).toBe(6);
      expect(packsIn(folder).length).toBeGreaterThan(1);
      expect(yield* status).toMatchObject({ failure: null, unread: [], damaged: false });
      const back = yield* newFolder;

      restoreInto(back, yield* asking(new URL(bucket.url).origin, bucket));
      expect(readFileSync(join(back, "large.bin")).equals(large)).toBe(true);
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("carries on after being killed, whatever it was doing", () =>
  Effect.gen(function* () {
    const { bucket, address, folder, breaks } = yield* startBreakableObjectStore;
    const data = yield* newFolder;

    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;

      yield* turnOn({ ...bucket, url: `${address}/family` });
      yield* backUp;
      const ask = yield* asking(address, bucket);
      const locks = () => {
        const kept = join(folder, "lumkin-backup/locks");

        return existsSync(kept) ? readdirSync(kept) : [];
      };
      const killed = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
        breaks.when = ({ method, path }) => method === "DELETE" && path.includes("/locks/");
        const child = spawn(restic, args, { ...ask, stdio: "ignore" });
        const closed = new Promise((done) => child.on("close", done));

        yield* eventually(Effect.try(() => expect(locks()).toHaveLength(1)));
        child.kill("SIGKILL");
        yield* Effect.promise(() => closed);
        breaks.when = () => false;
        expect(locks()).toHaveLength(1);
      });

      yield* killed("check");
      writeFileSync(join(data, "new.txt"), "new");
      yield* backUp;
      expect(yield* status).toMatchObject({ failure: null });
      expect(locks()).toEqual([]);

      yield* killed("backup", join(data, "new.txt"));
      tidyAgain(data);
      yield* backUp;
      expect(yield* status).toMatchObject({ failure: null, damaged: false });
      expect(locks()).toEqual([]);
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("thins out old copies", () =>
  Effect.gen(function* () {
    const { bucket, address } = yield* startObjectStore;
    const data = yield* newFolder;

    yield* Effect.gen(function* () {
      const { turnOn, backUp } = yield* Backups;

      yield* turnOn(bucket);
      yield* backUp;
      const ask = yield* asking(address, bucket);

      for (const time of ["10:00:00", "10:05:00", "10:10:00", "10:15:00"]) {
        execFileSync(restic, ["backup", ".", "--host=lumkin", `--time=2024-03-01 ${time}`], {
          ...ask,
          cwd: data,
        });
      }
      expect(snapshotsIn(ask)).toHaveLength(5);
      tidyAgain(data);
      yield* backUp;
      expect(snapshotsIn(ask)).toHaveLength(3);
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("notices a damaged backup, and doesn't forget it", () =>
  Effect.gen(function* () {
    const { bucket, folder } = yield* startObjectStore;
    const data = yield* newFolder;

    writeFileSync(join(data, "kept.bin"), randomBytes(200_000));

    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;

      yield* turnOn(bucket);
      yield* backUp;
      const [pack = ""] = packsIn(folder).toSorted(
        (one, other) => statSync(other).size - statSync(one).size,
      );
      const sound = readFileSync(pack);
      const bytes = Buffer.from(sound);

      bytes[1000] = (bytes[1000] ?? 0) ^ 1;
      writeFileSync(pack, bytes);
      tidyAgain(data);
      yield* backUp;
      expect(yield* status).toMatchObject({ failure: null, damaged: true });
      writeFileSync(pack, sound);
      tidyAgain(data);
      yield* backUp;
      expect(yield* status).toMatchObject({ failure: null, damaged: true });
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("names the files it couldn't read, and backs up the rest", () =>
  Effect.gen(function* () {
    const { bucket } = yield* startObjectStore;
    const data = yield* newFolder;
    const locked = join(data, "locked.txt");

    writeFileSync(locked, "unreadable");
    chmodSync(locked, 0o000);
    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;

      yield* turnOn(bucket);
      yield* backUp;
      expect(yield* status).toMatchObject({ failure: null, unread: [locked] });
      chmodSync(locked, 0o600);
      yield* backUp;
      expect(yield* status).toMatchObject({ failure: null, unread: [] });
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("backs up the rest when one database can't be copied, and says it isn't all safe", () =>
  Effect.gen(function* () {
    const { bucket, address } = yield* startObjectStore;
    const data = yield* newFolder;
    const nook = join(data, "nooks/lists");
    const broken = join(nook, "data.db");

    mkdirSync(nook, { recursive: true });
    yield* fill(join(nook, "nook.db"), 1);
    writeFileSync(broken, "not a database, however long it is to look at");
    yield* Effect.gen(function* () {
      const { turnOn, backUp, status } = yield* Backups;

      yield* turnOn(bucket);
      expect(yield* Effect.flip(backUp)).toMatchObject({
        _tag: "DatabasesNotCopied",
        files: [broken],
      });
      expect(yield* status).toMatchObject({
        safeUpTo: null,
        failure: { _tag: "DatabasesNotCopied" },
      });
      const back = yield* newFolder;

      restoreInto(back, yield* asking(address, bucket));
      expect(existsSync(join(back, "database-blocks/nooks/lists/nook.db/0/0"))).toBe(true);
      expect(readFileSync(join(back, "nooks/lists/data.db"), "utf8")).toContain("not a database");

      rmSync(broken);
      yield* fill(broken, 1);
      yield* backUp;
      const after = yield* status;

      expect(after).toMatchObject({ failure: null });
      expect(after._tag === "On" && after.safeUpTo).toBeGreaterThan(0);
    }).pipe(Effect.provide(backupsIn(data)));
  }).pipe(Effect.scoped),
);

it.live("won't start in a bucket that already has a backup", () =>
  Effect.gen(function* () {
    const { bucket } = yield* startObjectStore;
    const data = yield* newFolder;

    yield* Effect.gen(function* () {
      const { turnOn, backUp } = yield* Backups;

      yield* turnOn(bucket);
      yield* backUp;
    }).pipe(Effect.provide(backupsIn(data)));
    yield* Effect.gen(function* () {
      const { turnOn, status } = yield* Backups;

      expect(yield* Effect.flip(turnOn(bucket))).toMatchObject({ _tag: "BucketHasBackup" });
      expect(yield* status).toEqual({ _tag: "Off" });
    }).pipe(Effect.provide(backupsIn(yield* newFolder)));
  }).pipe(Effect.scoped),
);
