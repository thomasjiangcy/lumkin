import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";

import { readRecoveryCode } from "#backups/recovery-code.ts";
import { Restic } from "#backups/restic.ts";
import { lumkinWith } from "#cli/serve.ts";
import { startObjectStore } from "../files/object-store.ts";
import { eventually, type Home, type Person, twoPeople, using } from "../home.ts";
import { restic } from "./restic-program.ts";

const pageOf = Effect.fnUntraced(function* (home: Home, person: Person) {
  const { ask } = yield* using(home, person);
  const at = (path: string, body?: object) =>
    Effect.map(ask(`/connections/${path}`, body), ({ status, text }) => ({
      status,
      body: text === "" ? null : JSON.parse(text),
    }));

  return {
    at,
    use: (what: "backups" | "files", address: string, given: object = {}) =>
      at(`${what}/bucket`, {
        address,
        name: "backup",
        region: "us-east-1",
        keyId: "test-key",
        key: "test-secret",
        ...given,
      }),
    status: Effect.map(at("backups"), ({ body }) => body),
    code: Effect.map(at("backups/code", {}), ({ body }) => Redacted.make<string>(body.code)),
    saved: (id: string) => at("backups/code/saved", { id }),
  };
});

const running = () => lumkinWith({ restic: Restic.layerAt(restic) });

it.live("starts backing up once the recovery code is saved, and not before", () =>
  twoPeople(
    ([her], home) =>
      Effect.gen(function* () {
        const { address, folder } = yield* startObjectStore;
        const backup = join(dirname(folder), "backup");
        const page = yield* pageOf(home, her);
        const off = { on: null, codeToSave: null };

        mkdirSync(backup);
        expect(yield* page.status).toEqual(off);
        expect((yield* page.at("backups/code", {})).status).toBe(409);
        expect(yield* page.use("backups", address, { key: "wrong" })).toMatchObject({
          status: 422,
          body: { why: "key" },
        });
        expect(yield* page.status).toEqual(off);

        const { body } = yield* page.use("backups", address);
        const waiting = { name: "backup", host: new URL(address).host, changed: false };

        expect(body).toMatchObject({ on: null, codeToSave: waiting });
        expect(yield* readRecoveryCode(yield* page.code)).toMatchObject({
          bucket: { name: "backup", keyId: "test-key" },
        });
        expect(yield* page.saved(her.id)).toMatchObject({ status: 409 });
        expect(existsSync(join(backup, "lumkin-backup"))).toBe(false);

        expect((yield* page.saved(body.codeToSave.id)).body).toMatchObject({
          on: { name: "backup", trouble: null, damaged: false },
          codeToSave: null,
        });
        yield* eventually(
          Effect.filterOrFail(page.status, ({ on }) => on.safeUpTo !== null && on.trouble === null),
        );
        expect(existsSync(join(backup, "lumkin-backup/config"))).toBe(true);
      }),
    running,
  ),
);

it.live("carries on with the same backup when only the key changes", () =>
  twoPeople(
    ([her], home) =>
      Effect.gen(function* () {
        const { address, folder } = yield* startObjectStore;
        const page = yield* pageOf(home, her);

        mkdirSync(join(dirname(folder), "backup"));
        yield* page.saved((yield* page.use("backups", address)).body.codeToSave.id);
        const before = yield* readRecoveryCode(yield* page.code);
        const first = yield* eventually(
          Effect.filterOrFail(page.status, ({ on }) => on.safeUpTo !== null),
        );
        const { body } = yield* page.use("backups", address.replace("127.0.0.1", "localhost"));

        expect(body).toMatchObject({ on: first.on, codeToSave: { changed: true } });
        const { on } = (yield* page.saved(body.codeToSave.id)).body;
        const after = yield* readRecoveryCode(yield* page.code);

        expect(on.safeUpTo).toBeGreaterThanOrEqual(first.on.safeUpTo);
        expect(Redacted.value(after.password)).toBe(Redacted.value(before.password));
        expect(after.bucket.url).not.toBe(before.bucket.url);
      }),
    running,
  ),
);

it.live("never lets files and backups share a bucket", () =>
  twoPeople(
    ([her], home) =>
      Effect.gen(function* () {
        const { address, folder } = yield* startObjectStore;
        const page = yield* pageOf(home, her);

        mkdirSync(join(dirname(folder), "backup"));
        yield* page.saved((yield* page.use("backups", address)).body.codeToSave.id);
        yield* eventually(Effect.filterOrFail(page.status, ({ on }) => on.safeUpTo !== null));
        expect(yield* page.use("files", address)).toMatchObject({
          status: 422,
          body: { why: "has-backup" },
        });

        expect((yield* page.use("files", address, { name: "family" })).status).toBe(200);
        expect(yield* page.use("backups", address, { name: "family" })).toMatchObject({
          status: 422,
          body: { why: "has-files" },
        });
      }),
    running,
  ),
);
