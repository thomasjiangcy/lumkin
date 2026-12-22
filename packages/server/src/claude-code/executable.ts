import { access, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import * as sea from "node:sea";

import { Context, Data, Effect, Layer, Semaphore } from "effect";
import type * as NodePty from "node-pty";

import { dataDirectory } from "#data-directory.ts";
import { version } from "#version.ts";
import { type Downloader, downloader, type Release, release } from "./download.ts";

export class ClaudeCodeUnavailable extends Data.TaggedError("ClaudeCodeUnavailable")<{
  readonly message: string;
}> {}

export const unavailable = (message: string) => new ClaudeCodeUnavailable({ message });

const bundled = Effect.try({
  try: () =>
    createRequire(import.meta.resolve("@anthropic-ai/claude-agent-sdk")).resolve(
      `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
    ),
  catch: () => new ClaudeCodeUnavailable({ message: "Claude Code isn't on this machine" }),
});

const runtime = Effect.map(dataDirectory, (data) => join(resolve(data), "runtime"));

const loadPty = (directory: string): Promise<typeof NodePty> => {
  if (!sea.isSea()) {
    return import("node-pty");
  }
  const folder = join(directory, "node-pty", version);
  const unpacked = join(folder, "unpacked");

  return access(unpacked)
    .catch(async () => {
      for (const key of sea.getAssetKeys().filter((asset) => asset.startsWith("node-pty/"))) {
        const file = join(folder, key.slice("node-pty/".length));
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, new Uint8Array(sea.getRawAsset(key)), { mode: 0o755 });
      }
      await writeFile(unpacked, "");
    })
    .then(() => createRequire(join(folder, "package.json"))("./lib/index.js"));
};

const make = Effect.fnUntraced(function* (
  path: (memberId: string) => Effect.Effect<string, ClaudeCodeUnavailable>,
  download?: Downloader,
) {
  const directory = yield* runtime;
  const oneAtATime = yield* Semaphore.make(1);

  return ClaudeExecutable.of({
    path,
    download,
    terminals: Effect.tryPromise({
      try: () => loadPty(directory),
      catch: () => unavailable("Lumkin can't open a terminal on this machine"),
    }).pipe((effect) => oneAtATime.withPermit(effect)),
  });
});

export class ClaudeExecutable extends Context.Service<
  ClaudeExecutable,
  {
    readonly path: (memberId: string) => Effect.Effect<string, ClaudeCodeUnavailable>;
    readonly download: Downloader | undefined;
    readonly terminals: Effect.Effect<typeof NodePty, ClaudeCodeUnavailable>;
  }
>()("lumkin/claude-code/ClaudeExecutable") {
  static readonly layerFrom = (path: Effect.Effect<string, ClaudeCodeUnavailable>) =>
    Layer.effect(
      ClaudeExecutable,
      make(() => path),
    );

  static readonly layer = ClaudeExecutable.layerFrom(bundled);

  static readonly layerDownloaded = (release: Release, from?: string) =>
    Layer.effect(
      ClaudeExecutable,
      Effect.gen(function* () {
        const download = yield* downloader(release, join(yield* runtime, "claude-code"), from);

        return yield* make(
          (memberId) =>
            Effect.flatMap(download.finished(memberId), (state) =>
              state._tag === "Ready"
                ? Effect.succeed(state.path)
                : Effect.fail(unavailable("Claude Code couldn't be downloaded")),
            ),
          download,
        );
      }),
    );

  static readonly layerHere =
    sea.isSea() && release !== undefined
      ? ClaudeExecutable.layerDownloaded(release)
      : ClaudeExecutable.layer;
}
