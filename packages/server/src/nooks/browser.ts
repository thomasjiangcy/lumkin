import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

import { Context, Data, Effect, Layer, type Scope, Semaphore } from "effect";

import { dataDirectory } from "#data-directory.ts";
import { hasRoomFor } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { runtime } from "#unpacked.ts";

export class CantLook extends Data.TaggedError("CantLook")<{ readonly why: string }> {}

export const browserVersion = "159.0.8154.6";

type Build = { readonly name: string; readonly checksum: string; readonly size: number };

const builds: Readonly<Record<string, Build>> = {
  "darwin-arm64": {
    name: "mac-arm64",
    checksum: "b08e7beaf02a19e2ee5ed6955f9c3853ab9176cd5bb57ba87afbb82e9f81cc29",
    size: 105_717_002,
  },
  "linux-x64": {
    name: "linux64",
    checksum: "77a6442fd3c8acd3bef9e1067fc26f5ef464277d22f0e8cb58dc3e4077a3e458",
    size: 131_851_262,
  },
  "linux-arm64": {
    name: "linux-arm64",
    checksum: "e1262e9f4f244c441dcb54aa0e9abe4cf7b266ab02dc666fd975bd55aba9b3dc",
    size: 130_286_843,
  },
};

const unpackedSize = 300_000_000;

const wanted = ({ name, checksum, size }: Build): Wanted => ({
  url: `https://cdn.playwright.dev/builds/cft/${browserVersion}/${name}/chrome-headless-shell-${name}.zip`,
  name: "browser",
  checksum,
  size,
  packed: "zip",
});

const installing = (build: Build) =>
  Effect.gen(function* () {
    const directory = join(yield* runtime, "browser");
    const download = yield* downloader("browser", browserVersion, [wanted(build)], directory);
    const program = `browser/chrome-headless-shell-${build.name}/chrome-headless-shell`;

    return Effect.fnUntraced(function* (memberId: string) {
      const before = yield* download.state;

      if (before._tag === "Absent" || before._tag === "Failed") {
        yield* Effect.promise(() => mkdir(directory, { recursive: true }));

        if (!(yield* hasRoomFor(directory, build.size + unpackedSize))) {
          return yield* new CantLook({ why: "There isn't enough disk space for a browser." });
        }
      }
      const ended = yield* download.finished(memberId);

      return ended._tag === "Ready"
        ? join(download.folder, program)
        : yield* new CantLook({ why: "The browser couldn't be downloaded." });
    });
  });

type Ready = (memberId: string) => Effect.Effect<string | undefined, CantLook>;

const remove = (folder: string) =>
  Effect.promise(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }));

const withReady = Effect.fnUntraced(function* (ready: Ready) {
  const folders = join(yield* dataDirectory, "looking");

  yield* remove(folders);

  return {
    ready,
    oneAtATime: yield* Semaphore.make(1),
    newFolder: Effect.acquireRelease(
      Effect.promise(async () => {
        await mkdir(folders, { recursive: true, mode: 0o700 });

        return mkdtemp(join(folders, "/"));
      }),
      remove,
    ),
  };
});

export class NookBrowser extends Context.Service<
  NookBrowser,
  {
    readonly ready: Ready;
    readonly oneAtATime: Semaphore.Semaphore;
    readonly newFolder: Effect.Effect<string, never, Scope.Scope>;
  }
>()("lumkin/nooks/NookBrowser") {
  static readonly layer = Layer.effect(
    NookBrowser,
    Effect.gen(function* () {
      const build = builds[`${process.platform}-${process.arch}`];

      return yield* withReady(
        build === undefined
          ? () => new CantLook({ why: "There's no browser for this kind of computer." })
          : yield* installing(build),
      );
    }),
  );

  static readonly layerPlaywrights = Layer.effect(
    NookBrowser,
    withReady(() => Effect.undefined),
  );
}
