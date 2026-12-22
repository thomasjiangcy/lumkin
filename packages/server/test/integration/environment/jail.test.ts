import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, FileSystem, Path } from "effect";

import { Environment, readAll, run, writeAll } from "#environment/environment.ts";
import { layerAt } from "#environment/local.ts";
import { decode, encode } from "./suite.ts";

const timeout = Duration.seconds(20);
const maxBytes = 1_000_000;

const inJail = <A, E>(
  test: (outside: string) => Effect.Effect<A, E, Environment | FileSystem.FileSystem>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath);

    yield* fs.makeDirectory(path.join(root, "theirs"));
    yield* fs.writeFileString(path.join(root, "theirs/diary.txt"), "private");
    yield* fs.writeFileString(path.join(root, "secret.key"), "private");

    return yield* test(root).pipe(Effect.provide(layerAt(path.join(root, "mine"))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const succeeds = (command: string) =>
  Effect.map(run(command, { timeout }), ({ exitCode }) => exitCode === 0);

it.live("lets commands work in their own folder and the temporary one", () =>
  inJail(() =>
    Effect.gen(function* () {
      expect(yield* succeeds('echo hi > a && grep -q hi a && echo x > "$TMPDIR/b"')).toBe(true);
      expect(yield* succeeds("ls /usr/bin > /dev/null")).toBe(true);
    }),
  ),
);

it.live("keeps commands from everything outside their folder", () =>
  inJail((root) =>
    Effect.gen(function* () {
      const allowed: Array<string> = [];

      for (const attempt of [
        `cat '${root}/theirs/diary.txt'`,
        `ls '${root}/theirs'`,
        `cat '${root}/secret.key'`,
        "cat ../secret.key",
        `ln -sf '${root}/secret.key' link && cat link`,
        `ln '${root}/secret.key' hard && cat hard`,
        `echo x > '${root}/theirs/new.txt'`,
        `rm '${root}/theirs/diary.txt'`,
        `kill -0 ${process.pid}`,
      ]) {
        if (yield* succeeds(attempt)) {
          allowed.push(attempt);
        }
      }

      expect(allowed).toEqual([]);
      expect(readFileSync(`${root}/theirs/diary.txt`, "utf8")).toBe("private");
      expect(existsSync(`${root}/theirs/new.txt`)).toBe(false);
    }),
  ),
);

it.live("keeps the file tools inside too, even through links a command planted", () =>
  inJail((root) =>
    Effect.gen(function* () {
      yield* run(`ln -s '${root}/secret.key' key; ln -s '${root}/theirs' folder`, { timeout });

      for (const file of [
        `${root}/secret.key`,
        "../secret.key",
        "key",
        "folder/diary.txt",
        "/etc/master.passwd",
      ]) {
        const read = yield* Effect.exit(readAll(file, { maxBytes }));
        expect([file, read._tag]).toEqual([file, "Failure"]);
      }
      for (const file of [`${root}/theirs/new.txt`, "../new.txt", "folder/new.txt"]) {
        const written = yield* Effect.exit(writeAll(file, encode("x")));
        expect([file, written._tag]).toEqual([file, "Failure"]);
      }
      yield* writeAll("key", encode("mine"));

      expect(decode(yield* readAll("key", { maxBytes }))).toBe("mine");
      expect(readFileSync(`${root}/secret.key`, "utf8")).toBe("private");
      expect([existsSync(`${root}/theirs/new.txt`), existsSync(`${root}/new.txt`)]).toEqual([
        false,
        false,
      ]);
    }),
  ),
);

it.live("keeps commands off the network, this machine's own ports included", () =>
  inJail(() =>
    Effect.gen(function* () {
      const server = createServer((_, response) => response.end("hello"));
      const port = yield* Effect.acquireRelease(
        Effect.callback<number>((resume) => {
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            resume(Effect.succeed(typeof address === "object" ? (address?.port ?? 0) : 0));
          });
        }),
        () => Effect.sync(() => server.close()),
      );
      const outside = yield* Effect.promise(() => fetch(`http://127.0.0.1:${port}`));

      expect(outside.status).toBe(200);
      expect(yield* succeeds("command -v curl")).toBe(true);
      for (const host of ["127.0.0.1", "localhost", "0.0.0.0"]) {
        const { stdout } = yield* run(`curl -s -m 3 http://${host}:${port}`, { timeout });
        expect(stdout).toBe("");
      }
    }).pipe(Effect.scoped),
  ),
);

it.live("handles names with spaces, quotes and dashes", () =>
  inJail(() =>
    Effect.gen(function* () {
      for (const file of ["-n", 'it\'s here/a "b" $HOME.txt', "new\nline"]) {
        yield* writeAll(file, encode(file));
        expect(decode(yield* readAll(file, { maxBytes }))).toBe(file);
      }
    }),
  ),
);
