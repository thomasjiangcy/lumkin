import { createRequire } from "node:module";
import { join } from "node:path";
import * as sea from "node:sea";

import { Context, Data, Effect, Layer, Semaphore } from "effect";
import type * as NodePty from "node-pty";

import { runtime, unpacked } from "#unpacked.ts";
import type { Downloader } from "#downloads.ts";
import { claudeCodeDownloader, type Release, release } from "./download.ts";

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

const loadPty = async (directory: string): Promise<typeof NodePty> =>
  sea.isSea()
    ? createRequire(join(await unpacked(directory, "node-pty"), "package.json"))("./lib/index.js")
    : import("node-pty");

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
        const download = yield* claudeCodeDownloader(
          release,
          join(yield* runtime, "claude-code"),
          from,
        );

        return yield* make(
          (memberId) =>
            Effect.flatMap(download.finished(memberId), (state) =>
              state._tag === "Ready"
                ? Effect.succeed(join(download.folder, "claude"))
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
