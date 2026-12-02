import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, FileSystem, Layer, Ref, Schedule } from "effect";

import { ClaudeCode, downloaded } from "#connections/claude-code.ts";
import { downloader, type Release } from "#connections/claude-code-download.ts";

const program = new TextEncoder().encode("#!/bin/sh\necho 'Claude Code'\n".repeat(2000));

const releaseOf = (version: string, content: Uint8Array): Release => ({
  version,
  platform: "test-platform",
  checksum: createHash("sha256").update(content).digest("hex"),
  size: content.length,
});

/**
 * A stand-in for Anthropic's download server, serving `content` compressed for any release. Held,
 * it sends the first half, and the rest only once released.
 */
const startServer = (content: Uint8Array, held = false) =>
  Effect.gen(function* () {
    const requests = yield* Ref.make(0);
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const compressed = zstdCompressSync(content);
    const server = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<ReturnType<typeof createServer>>((listening) => {
            const server = createServer((request, response) => {
              Effect.runSync(Ref.update(requests, (count) => count + 1));
              if (!request.url?.endsWith("/test-platform/claude.zst")) {
                response.writeHead(404).end();
                return;
              }
              response.writeHead(200, { "content-length": String(compressed.length) });
              const half = Math.floor(compressed.length / 2);
              response.write(compressed.subarray(0, half));
              void (held ? released : Promise.resolve()).then(() =>
                response.end(compressed.subarray(half)),
              );
            });
            server.listen(0, "127.0.0.1", () => listening(server));
          }),
      ),
      (server) =>
        Effect.sync(() => {
          release();
          server.closeAllConnections();
          server.close();
        }),
    );
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    return { url: `http://127.0.0.1:${port}`, requests, release: Effect.sync(() => release()) };
  });

const until = <A, E, R>(effect: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  effect.pipe(
    Effect.filterOrFail(done),
    Effect.retry(Schedule.spaced(Duration.millis(20))),
    Effect.timeout(Duration.seconds(10)),
  );

const newFolder = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped());

it.live("downloads Claude Code the first time it's wanted, and keeps it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* newFolder;
    const { url, requests } = yield* startServer(program);
    const download = yield* downloader(releaseOf("2.0.0", program), folder, url);

    expect(yield* download.state).toEqual({ _tag: "Downloading", received: 0, total: null });
    const ready = yield* until(download.state, ({ _tag }) => _tag === "Ready");
    const path = join(folder, "2.0.0", "claude");

    expect(ready).toEqual({ _tag: "Ready", path });
    expect(new Uint8Array(yield* fs.readFile(path))).toEqual(program);
    // A program, which it can run.
    expect(((yield* fs.stat(path)).mode & 0o111) !== 0).toBe(true);
    // Kept, so it isn't downloaded again, also by a Lumkin started again.
    expect((yield* (yield* downloader(releaseOf("2.0.0", program), folder, url)).state)._tag).toBe(
      "Ready",
    );
    expect(yield* Ref.get(requests)).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("says how much has come while it downloads", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { url, release } = yield* startServer(program, true);
    const download = yield* downloader(releaseOf("2.0.0", program), folder, url);

    yield* download.state;
    const partway = yield* until(
      download.state,
      (state) => state._tag === "Downloading" && state.received > 0,
    );
    yield* release;

    expect(partway).toMatchObject({ _tag: "Downloading", total: expect.any(Number) });
    if (partway._tag === "Downloading") {
      expect(partway.received).toBeLessThan(partway.total ?? 0);
    }
    expect((yield* until(download.state, ({ _tag }) => _tag === "Ready"))._tag).toBe("Ready");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("refuses a download that isn't the release, until asked to try again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* newFolder;
    const wrong = yield* startServer(new TextEncoder().encode("Something else."));
    const right = yield* startServer(program);

    const failing = yield* downloader(releaseOf("2.0.0", program), folder, wrong.url);
    yield* failing.state;
    const failed = yield* until(failing.state, ({ _tag }) => _tag !== "Downloading");

    expect(failed).toEqual({
      _tag: "Failed",
      message: "What was downloaded isn't the Claude Code it should be.",
    });
    expect(yield* fs.exists(join(folder, "2.0.0", "claude"))).toBe(false);
    // Asked again, it still says so, rather than download again by itself.
    expect((yield* failing.state)._tag).toBe("Failed");
    expect(yield* Ref.get(wrong.requests)).toBe(1);

    const retried = yield* downloader(releaseOf("2.0.0", program), folder, right.url);
    yield* retried.retry;
    expect((yield* until(retried.state, ({ _tag }) => _tag === "Ready"))._tag).toBe("Ready");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("deletes an older release once a newer one is downloaded", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* newFolder;
    const { url } = yield* startServer(program);
    yield* fs.makeDirectory(join(folder, "1.0.0"));
    yield* fs.writeFileString(join(folder, "1.0.0", "claude"), "Old.");
    const download = yield* downloader(releaseOf("2.0.0", program), folder, url);

    yield* download.state;
    yield* until(download.state, ({ _tag }) => _tag === "Ready");

    expect(yield* fs.readDirectory(folder)).toEqual(["2.0.0"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** Lumkin's ClaudeCode as a release has it, downloading from `url` into a new data folder. */
const Released = (url: string, release: Release) =>
  Effect.gen(function* () {
    const data = yield* newFolder;
    return downloaded(release, url).pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            HOME: data,
            PATH: process.env["PATH"],
            LUMKIN_DATA_DIR: data,
          }),
        ),
      ),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

it.live("tells the owner how the download goes before Claude Code can be asked", () =>
  Effect.gen(function* () {
    const { url, release } = yield* startServer(program, true);
    const releaseInfo = releaseOf("2.0.0", program);

    const [first, partway, executable] = yield* Effect.gen(function* () {
      const claudeCode = yield* ClaudeCode;
      const first = yield* claudeCode.status;
      const partway = yield* until(
        claudeCode.status,
        (status) => status._tag === "Downloading" && status.received > 0,
      );
      // Not to be run until it's all here.
      const executable = yield* Effect.flip(claudeCode.executable);
      yield* release;
      return [first, partway, executable] as const;
    }).pipe(Effect.provide(Released(url, releaseInfo)));

    expect(first).toEqual({ _tag: "Downloading", received: 0, total: null });
    expect(partway).toMatchObject({ _tag: "Downloading", total: expect.any(Number) });
    expect(executable.message).toBe("Claude Code isn't downloaded yet");
  }).pipe(Effect.scoped),
);

it.live("says when the download failed, and downloads again when asked", () =>
  Effect.gen(function* () {
    const wrong = yield* startServer(new TextEncoder().encode("Something else."));

    const [failed, retried] = yield* Effect.gen(function* () {
      const claudeCode = yield* ClaudeCode;
      yield* claudeCode.status;
      const failed = yield* until(claudeCode.status, ({ _tag }) => _tag !== "Downloading");
      const retried = yield* claudeCode.retryDownload;
      yield* until(Ref.get(wrong.requests), (count) => count === 2);
      return [failed, retried] as const;
    }).pipe(Effect.provide(Released(wrong.url, releaseOf("2.0.0", program))));

    expect(failed).toEqual({ _tag: "DownloadFailed" });
    expect(retried).toEqual({ _tag: "Downloading", received: 0, total: null });
    expect(yield* Ref.get(wrong.requests)).toBe(2);
  }).pipe(Effect.scoped),
);
