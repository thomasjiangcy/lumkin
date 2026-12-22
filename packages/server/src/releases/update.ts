import { createHash } from "node:crypto";

import { Data, Duration, Effect, FileSystem, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { buildHere } from "./builds.ts";
import { Releases } from "./releases.ts";
import { signedDigest } from "./signature.ts";

export class UpdateFailed extends Data.TaggedError("UpdateFailed")<{ readonly message: string }> {}

const answersWithin = Duration.seconds(30);
const downloadsWithin = Duration.minutes(30);

export const replaceWith = Effect.fn("releases.replaceWith")(
  function* (version: string, executable: string, cache: string) {
    if (buildHere === undefined) {
      return yield* new UpdateFailed({
        message: `There's no build for ${process.platform} on ${process.arch}.`,
      });
    }

    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    const { address, signedBy } = yield* Releases;
    const { file } = buildHere;
    const release = `${address}/download/v${version}`;
    const signatures = yield* client
      .get(`${release}/lumkin.sigstore.json`)
      .pipe(Effect.flatMap((response) => response.json));
    const expected = yield* signedDigest(signatures, signedBy(version), file, cache);
    const partial = yield* Effect.acquireRelease(
      Effect.succeed(`${executable}.${version}.partial`),
      (partial) => Effect.ignore(fs.remove(partial, { force: true })),
    );
    const digest = createHash("sha256");
    const response = yield* client.get(`${release}/${file}`);

    yield* response.stream.pipe(
      Stream.tap((chunk) => Effect.sync(() => digest.update(chunk))),
      Stream.run(fs.sink(partial, { mode: 0o755 })),
      Effect.timeout(downloadsWithin),
    );
    if (digest.digest("hex") !== expected) {
      return yield* new UpdateFailed({ message: `${file} isn't the file that was signed.` });
    }

    const said = yield* spawner
      .string(ChildProcess.make(partial, ["version"]))
      .pipe(Effect.timeout(answersWithin));

    if (said.trim() !== version) {
      return yield* new UpdateFailed({ message: `${file} doesn't run as ${version} here.` });
    }

    yield* fs.rename(partial, executable);
  },
  Effect.scoped,
  Effect.mapError((error) => new UpdateFailed({ message: error.message })),
  Effect.provide(FetchHttpClient.layer),
);

export const restartAs = (executable: string, ...args: ReadonlyArray<string>) =>
  Effect.sync(() => {
    process.execve?.(executable, [executable, ...args], process.env);
  });
