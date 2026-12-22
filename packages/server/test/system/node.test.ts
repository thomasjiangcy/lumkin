import { dirname } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Database } from "#database/database.ts";
import { IdentityFile, identityFile } from "#machines/identity.ts";
import { answer, newKey } from "#machines/keys.ts";
import { run, runUntil, serve } from "./lumkin.ts";

const inDatabase = <A, E>(directory: string, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.provide(
    effect,
    Database.pipe(
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory })),
      ),
    ),
  );

it.live(
  "says what's wrong when it hasn't joined, or the code isn't right",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = { HOME: yield* fs.makeTempDirectoryScoped() };
      const lumkin = yield* serve({ LUMKIN_DATA_DIR: yield* fs.makeTempDirectoryScoped() });

      const early = yield* run(["node"], home);
      expect(early).toMatchObject({ code: 1 });
      expect(early.stderr).toContain("hasn't joined a Lumkin yet");

      const wrong = yield* run(["node", "join", lumkin.url, "AAAA-AAAA-AAAA"], home);
      expect(wrong).toMatchObject({ code: 1 });
      expect(wrong.stderr).toContain("Ask Lumkin for a new one");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

it.live(
  "comes back by itself, and leaves when another takes over",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const home = { HOME: yield* fs.makeTempDirectoryScoped() };
      const lumkin = yield* serve({ LUMKIN_DATA_DIR: directory });
      const privateKey = newKey();
      const file = identityFile(home.HOME);

      yield* fs.makeDirectory(dirname(file), { recursive: true });
      yield* fs.writeFileString(
        file,
        yield* Schema.encodeEffect(IdentityFile)({ address: lumkin.url, privateKey }),
      );
      yield* inDatabase(
        directory,
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) =>
            sql`insert into machines ${sql.insert({
              name: "optiplex",
              public_key: Buffer.from(answer(privateKey, lumkin.url, "").publicKey, "base64url"),
              os: "linux",
              os_version: "Debian 13",
              arch: "x64",
              version: "0.0.1",
              last_seen_at: 0,
              created_at: 0,
            })}`,
        ),
      );

      const node = yield* runUntil(["node"], home);
      yield* node.says(`Connected to ${lumkin.url} as optiplex`);
      yield* lumkin.stop;
      yield* node.says("Lost the connection to Lumkin");
      yield* serve({
        LUMKIN_DATA_DIR: directory,
        LUMKIN_PORT: new URL(lumkin.url).port,
        LUMKIN_URL: lumkin.url,
      });
      yield* node.says(`Connected to ${lumkin.url} as optiplex`);

      const another = yield* runUntil(["node"], home);
      yield* another.says(`Connected to ${lumkin.url} as optiplex`);
      yield* node.says("Another lumkin node on this machine took over");
      expect(yield* node.ended).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
