import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option, Path, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { dataDirectory } from "#database/database.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { NewDatabase } from "../new-database.ts";
import { secretStoreSuite } from "./suite.ts";

secretStoreSuite("local secrets", LocalSecrets.layer.pipe(Layer.provideMerge(NewDatabase)));

/** A store on the same database as the others, with the key in `name` under the data directory. */
const withKey = (name: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return LocalSecrets.layerAt(path.join(yield* dataDirectory, name));
  }).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const getWith = <E, R>(store: Layer.Layer<SecretStore, E, R>, name: string) =>
  Effect.flatMap(SecretStore, (secrets) => secrets.get(name)).pipe(Effect.provide(store));

it.live("makes a key only its user can read, and keeps no value in the clear", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SecretStore;
    yield* store.set("gateway-key", Redacted.make("sk-plain-value"));

    const info = yield* fs.stat(path.join(yield* dataDirectory, "secret.key"));
    const rows = yield* sql<{
      readonly nonce: Uint8Array;
      readonly ciphertext: Uint8Array;
      readonly tag: Uint8Array;
    }>`select nonce, ciphertext, tag from secrets`;
    const stored = Buffer.concat(
      rows.flatMap(({ nonce, ciphertext, tag }) => [nonce, ciphertext, tag]),
    );

    expect(info.mode & 0o777).toBe(0o600);
    expect(rows).toHaveLength(1);
    expect(stored.length).toBeGreaterThan("sk-plain-value".length);
    expect(stored.includes("sk-plain-value")).toBe(false);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(LocalSecrets.layer.pipe(Layer.provideMerge(NewDatabase)), NodeServices.layer),
    ),
  ),
);

it.live("reads values again after a restart, but not with another key", () =>
  Effect.gen(function* () {
    const first = yield* Layer.build(withKey("secret.key"));
    yield* Effect.flatMap(SecretStore, (store) =>
      store.set("gateway-key", Redacted.make("sk-kept")),
    ).pipe(Effect.provide(first));

    const again = yield* getWith(withKey("secret.key"), "gateway-key");
    const other = yield* Effect.flip(getWith(withKey("other.key"), "gateway-key"));

    expect(Option.map(again, Redacted.value)).toEqual(Option.some("sk-kept"));
    expect(other.message).toContain("can't be read with this key");
  }).pipe(Effect.scoped, Effect.provide(NewDatabase)),
);

it.live("can't read a value moved to another name", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SecretStore;
    yield* store.set("gateway-key", Redacted.make("sk-moved"));
    yield* sql`update secrets set name = 'search-key' where name = 'gateway-key'`;

    const error = yield* Effect.flip(store.get("search-key"));

    expect(error.message).toContain("can't be read with this key");
  }).pipe(Effect.provide(LocalSecrets.layer.pipe(Layer.provideMerge(NewDatabase)))),
);
