import { existsSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { readRecoveryCode } from "#backups/recovery-code.ts";
import { Restic } from "#backups/restic.ts";
import { lumkinWith } from "../local-workspaces.ts";
import { bucketRequests } from "#files/s3.ts";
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
        evenIfBroad: true,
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

it.live("refuses a bucket anyone can read, and a key that opens others unless told to", () =>
  twoPeople(
    ([her], home) =>
      Effect.gen(function* () {
        const { address, bucket, folder } = yield* startObjectStore;
        const page = yield* pageOf(home, her);
        const letAnyone = (Action: string, Resource: string) =>
          Effect.flatMap(bucketRequests(bucket), ({ send }) =>
            send("PUT", "", {
              query: { policy: "" },
              body: new TextEncoder().encode(
                JSON.stringify({
                  Version: "2012-10-17",
                  Statement: [{ Effect: "Allow", Principal: "*", Action, Resource }],
                }),
              ),
            }),
          ).pipe(Effect.provide(FetchHttpClient.layer));
        const use = (what: "backups" | "files", evenIfBroad: boolean) =>
          page.use(what, address, { name: "family", evenIfBroad });
        const refused = (why: string) => ({ status: 422, body: { why } });

        for (const what of ["backups", "files"] as const) {
          yield* letAnyone("s3:GetObject", "arn:aws:s3:::family/*");
          expect(yield* use(what, true)).toMatchObject(refused("public"));
          yield* letAnyone("s3:ListBucket", "arn:aws:s3:::family");
          expect(yield* use(what, true)).toMatchObject(refused("public"));
        }
        yield* Effect.flatMap(bucketRequests(bucket), ({ send }) =>
          send("DELETE", "", { query: { policy: "" } }),
        ).pipe(Effect.provide(FetchHttpClient.layer));

        expect(yield* page.status).toEqual({ on: null, codeToSave: null });
        expect(existsSync(join(folder, "check")) ? readdirSync(join(folder, "check")) : []).toEqual(
          [],
        );

        mkdirSync(join(dirname(folder), "photos"));
        expect(yield* use("backups", false)).toMatchObject(refused("broad-key"));
        expect(yield* use("files", false)).toMatchObject(refused("broad-key"));
        expect((yield* use("backups", true)).status).toBe(200);

        rmdirSync(join(dirname(folder), "photos"));
        expect((yield* use("backups", false)).status).toBe(200);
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
