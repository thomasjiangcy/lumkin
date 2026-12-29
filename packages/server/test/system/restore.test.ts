import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Option, Redacted } from "effect";

import { Backups } from "#backups/backups.ts";
import { savedKeys } from "#backups/keys.ts";
import { recoveryCode } from "#backups/recovery-code.ts";
import { resticVersion } from "#backups/restic.ts";
import { backupsIn, restic } from "../integration/backups/restoring.ts";
import { startObjectStore } from "../integration/files/object-store.ts";
import { run, serve } from "./lumkin.ts";

const newFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return realpathSync(yield* fs.makeTempDirectoryScoped());
});

const newServer = Effect.gen(function* () {
  const data = yield* newFolder;
  const downloaded = join(data, "runtime/restic", resticVersion);

  mkdirSync(downloaded, { recursive: true });
  copyFileSync(restic, join(downloaded, "restic"));

  return data;
});

const words = (file: string) => {
  using database = new DatabaseSync(file);

  return database.prepare("select words from things").all();
};

const backedUp = Effect.gen(function* () {
  const { bucket } = yield* startObjectStore;
  const old = yield* newFolder;
  const nook = join(old, "nooks/lists");

  mkdirSync(join(old, "people/her/workspace"), { recursive: true });
  mkdirSync(nook, { recursive: true });
  writeFileSync(join(old, "people/her/workspace/plan.txt"), "the plan");
  for (const name of ["nook.db", "data.db"]) {
    using database = new DatabaseSync(join(nook, name));

    database.exec(`create table things (words); insert into things values ('${name}')`);
  }
  const code = yield* Effect.gen(function* () {
    const { turnOn, backUp } = yield* Backups;

    yield* turnOn(bucket);
    yield* backUp;

    return recoveryCode(Option.getOrThrow(yield* savedKeys));
  }).pipe(Effect.provide(backupsIn(old)));

  return Redacted.value(code);
});

it.live("brings everything back on a new server, which starts and goes on backing up", () =>
  Effect.gen(function* () {
    const code = yield* backedUp;
    const data = yield* newServer;
    const env = { LUMKIN_DATA_DIR: data };
    const asked = yield* run(["restore"], env, code);

    expect(asked.code).toBe(1);
    expect(asked.stdout).toContain("the old server is probably still running");
    expect(asked.stderr).toContain("--stopped");
    expect(existsSync(join(data, "control.db"))).toBe(false);

    const wrapped = code.replaceAll(/(.{60})/g, "$1\n");
    const restored = yield* run(["restore", "--stopped"], env, `${wrapped}\n`);

    expect(restored).toMatchObject({ code: 0, stderr: "" });
    expect(restored.stdout).toContain("Found your backups in family.");
    expect(restored.stdout).toContain("Everything is back.");
    expect(restored.stdout).not.toContain(code);
    expect(readdirSync(data).toSorted()).toEqual([
      "control.db",
      "nooks",
      "people",
      "runtime",
      "secret.key",
    ]);
    expect(readFileSync(join(data, "people/her/workspace/plan.txt"), "utf8")).toBe("the plan");
    expect(words(join(data, "nooks/lists/nook.db"))).toEqual([{ words: "nook.db" }]);
    expect(words(join(data, "nooks/lists/data.db"))).toEqual([{ words: "data.db" }]);

    yield* Effect.gen(function* () {
      const { backUp, status } = yield* Backups;

      yield* backUp;
      expect(yield* status).toMatchObject({ _tag: "On", name: "family", failure: null });
    }).pipe(Effect.provide(backupsIn(data)));

    const again = yield* run(["restore", "--stopped"], env, code);

    expect(again.code).toBe(1);
    expect(again.stderr).toContain("There's already something in");

    yield* (yield* serve(env)).stop;
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("won't start on half a restore, and finishes one that was cut off", () =>
  Effect.gen(function* () {
    const code = yield* backedUp;
    const data = yield* newServer;
    const env = { LUMKIN_DATA_DIR: data };

    yield* run(["restore", "--stopped"], env, code);
    const contents = join(data, "restoring/contents");

    mkdirSync(contents, { recursive: true });
    for (const name of ["control.db", "secret.key"]) {
      renameSync(join(data, name), join(contents, name));
    }
    const early = yield* run(["serve"], { ...env, LUMKIN_URL: "http://localhost:1" });

    expect(early.code).toBe(1);
    expect(early.stderr).toContain("Run lumkin restore again to finish it.");
    expect(existsSync(join(data, "control.db"))).toBe(false);

    writeFileSync(join(data, "restoring/ready"), "");
    expect(yield* run(["restore"], env)).toMatchObject({ code: 0, stderr: "" });
    expect(existsSync(join(data, "control.db"))).toBe(true);
    expect(existsSync(join(data, "restoring"))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("says what's wrong with a code it can't use", () =>
  Effect.gen(function* () {
    const code = yield* backedUp;
    const data = yield* newServer;
    const other = Redacted.value(
      recoveryCode({
        bucket: {
          url: "http://127.0.0.1:9/family",
          name: "family",
          region: "us-east-1",
          keyId: "test-key",
          key: Redacted.make("test-secret"),
        },
        password: Redacted.make("another"),
      }),
    );
    const tried = (text: string) =>
      Effect.map(run(["restore", "--stopped"], { LUMKIN_DATA_DIR: data }, text), (exited) => {
        expect(exited.code).toBe(1);

        return exited.stderr;
      });

    expect(yield* tried(code.slice(0, -1))).toContain("That isn't a whole recovery code.");
    expect(yield* tried("hello")).toContain("That isn't a whole recovery code.");
    expect(yield* tried(other)).toContain("The bucket isn't answering.");
    expect(existsSync(join(data, "control.db"))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
