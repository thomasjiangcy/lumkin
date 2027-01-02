import { createHash } from "node:crypto";
import { dirname } from "node:path";

import { Data, Duration, Effect, FileSystem, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { overHttp1 } from "#slow-http2-workaround.ts";
import { buildHere } from "./builds.ts";
import { isRelease, Releases } from "./releases.ts";
import type { WhyNotUpdated } from "./request.ts";
import { signedDigest } from "./signature.ts";

export class UpdateFailed extends Data.TaggedError("UpdateFailed")<{
  readonly message: string;
  readonly because?: WhyNotUpdated | undefined;
}> {}

export const failsBecause = (because: WhyNotUpdated) =>
  Effect.mapError(
    ({ message }: { readonly message: string }) => new UpdateFailed({ message, because }),
  );

const answersWithin = Duration.seconds(30);
const downloadsWithin = Duration.minutes(30);

export const flush = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* fs.open(path);

  yield* file.sync;
}, Effect.scoped);

export const moveInto = Effect.fnUntraced(function* (file: string, place: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* flush(file);
  yield* fs.rename(file, place);
  yield* flush(dirname(place));
});

export const newest = Effect.gen(function* () {
  const { address } = yield* Releases;
  const { headers } = yield* HttpClient.get(`${address}/latest`).pipe(
    Effect.timeout(answersWithin),
  );
  const [, version] = /\/tag\/v([^/]+)$/.exec(headers["location"] ?? "") ?? [];

  if (version === undefined || !isRelease(version)) {
    return yield* new UpdateFailed({ message: `${address} doesn't say which release is newest.` });
  }

  return version;
}).pipe(
  Effect.withSpan("releases.newest"),
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
);

export const downloadSigned = Effect.fn("releases.downloadSigned")(
  function* (version: string, file: string, place: string, cache: string) {
    const fs = yield* FileSystem.FileSystem;
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    const { address, signedBy } = yield* Releases;
    const release = `${address}/download/v${version}`;
    const signatures = yield* client
      .get(`${release}/lumkin.sigstore.json`)
      .pipe(Effect.flatMap((response) => response.json));
    const expected = yield* signedDigest(signatures, signedBy(version), file, cache);
    const digest = createHash("sha256");
    const response = yield* client.get(`${release}/${file}`);

    yield* response.stream.pipe(
      Stream.tap((chunk) => Effect.sync(() => digest.update(chunk))),
      Stream.run(fs.sink(place, { mode: 0o755 })),
      Effect.timeout(downloadsWithin),
    );
    if (digest.digest("hex") !== expected) {
      yield* fs.remove(place, { force: true });
      return yield* new UpdateFailed({ message: `${file} isn't the file that was signed.` });
    }
  },
  Effect.mapError((error) => new UpdateFailed({ message: error.message })),
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, overHttp1),
);

export const download = Effect.fn("releases.download")(
  function* (version: string, executable: string, cache: string) {
    if (buildHere === undefined) {
      return yield* new UpdateFailed({
        message: `There's no build for ${process.platform} on ${process.arch}.`,
      });
    }

    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { file } = buildHere;
    const partial = yield* Effect.acquireRelease(
      Effect.succeed(`${executable}.${version}.partial`),
      (partial) => Effect.ignore(fs.remove(partial, { force: true })),
    );

    yield* downloadSigned(version, file, partial, cache);

    const said = yield* spawner
      .string(ChildProcess.make(partial, ["version"]))
      .pipe(Effect.timeout(answersWithin));

    if (said.trim() !== version) {
      return yield* new UpdateFailed({ message: `${file} doesn't run as ${version} here.` });
    }

    return partial;
  },
  Effect.mapError((error) => new UpdateFailed({ message: error.message })),
);

export const replaceWith = Effect.fn("releases.replaceWith")(
  function* (version: string, executable: string, cache: string) {
    yield* moveInto(yield* download(version, executable, cache), executable);
  },
  Effect.scoped,
  Effect.mapError((error) => new UpdateFailed({ message: error.message })),
);

export const restartAs = (executable: string, ...args: ReadonlyArray<string>) =>
  Effect.sync(() => {
    process.execve?.(executable, [executable, ...args], process.env);
  });
