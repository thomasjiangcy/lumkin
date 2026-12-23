import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, Fiber, FileSystem, Layer, Ref, Schedule } from "effect";

import { ClaudeExecutable } from "#claude-code/executable.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { claudeCodeDownloader, type Release } from "#claude-code/download.ts";
import { Member } from "#member/member.ts";

const program = new TextEncoder().encode("#!/bin/sh\necho 'Claude Code'\n".repeat(2000));

const releaseOf = (version: string, content: Uint8Array): Release => ({
  version,
  platform: "test-platform",
  checksum: createHash("sha256").update(content).digest("hex"),
  size: content.length,
});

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

it.live("downloads Claude Code only once asked to, and keeps it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* newFolder;
    const { url, requests } = yield* startServer(program);
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    expect(yield* download.state).toEqual({ _tag: "Absent" });
    expect(yield* download.state).toEqual({ _tag: "Absent" });
    expect(yield* Ref.get(requests)).toBe(0);
    expect(yield* download.start("ana")).toEqual({ _tag: "Downloading", received: 0, total: null });
    const ready = yield* until(download.state, ({ _tag }) => _tag === "Ready");
    const path = join(folder, "2.0.0", "claude");

    expect(ready).toEqual({ _tag: "Ready" });
    expect(new Uint8Array(yield* fs.readFile(path))).toEqual(program);
    expect(((yield* fs.stat(path)).mode & 0o111) !== 0).toBe(true);
    expect(
      (yield* (yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url)).state)._tag,
    ).toBe("Ready");
    expect(yield* Ref.get(requests)).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("says how much has come while it downloads", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { url, release } = yield* startServer(program, true);
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    yield* download.start("ana");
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

    const failing = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, wrong.url);
    yield* failing.start("ana");
    const failed = yield* until(failing.state, ({ _tag }) => _tag !== "Downloading");

    expect(failed).toEqual({
      _tag: "Failed",
      message: "What was downloaded isn't the Claude Code it should be.",
    });
    expect(yield* fs.exists(join(folder, "2.0.0", "claude"))).toBe(false);
    expect((yield* failing.state)._tag).toBe("Failed");
    expect(yield* Ref.get(wrong.requests)).toBe(1);

    const retried = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, right.url);
    yield* retried.start("ana");
    expect((yield* until(retried.state, ({ _tag }) => _tag === "Ready"))._tag).toBe("Ready");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("stops a download when cancelled, keeping nothing, and can start again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* newFolder;
    const { url, release, requests } = yield* startServer(program, true);
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    yield* download.start("ana");
    yield* until(download.state, (state) => state._tag === "Downloading" && state.received > 0);
    const waiting = yield* Effect.forkChild(download.finished("ana"), { startImmediately: true });
    yield* download.cancel("ana");

    expect(yield* download.state).toEqual({ _tag: "Absent" });
    expect((yield* Fiber.join(waiting))._tag).not.toBe("Ready");
    expect(yield* fs.readDirectory(folder)).toEqual([]);

    yield* release;
    yield* download.start("ana");
    expect((yield* until(download.state, ({ _tag }) => _tag === "Ready"))._tag).toBe("Ready");
    expect(yield* Ref.get(requests)).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("downloads once for two people, until neither wants it", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { url, release, requests } = yield* startServer(program, true);
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    yield* download.start("ana");
    yield* download.start("ben");
    yield* until(download.state, (state) => state._tag === "Downloading" && state.received > 0);
    yield* download.cancel("ana");
    expect((yield* download.state)._tag).toBe("Downloading");
    yield* download.cancel("ben");
    expect((yield* download.state)._tag).toBe("Absent");

    yield* download.start("ana");
    yield* download.start("ben");
    yield* download.cancel("ana");
    yield* release;
    expect((yield* until(download.state, ({ _tag }) => _tag !== "Downloading"))._tag).toBe("Ready");
    expect(yield* Ref.get(requests)).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("keeps a download that starts while the files are being checked", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { url, release, requests } = yield* startServer(program, true);
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    const checking = yield* Effect.forkChild(download.state, { startImmediately: true });
    yield* download.start("ana");

    expect((yield* Fiber.join(checking))._tag).toBe("Downloading");
    expect((yield* download.start("ben"))._tag).toBe("Downloading");
    yield* release;
    expect((yield* until(download.state, ({ _tag }) => _tag !== "Downloading"))._tag).toBe("Ready");
    expect(yield* Ref.get(requests)).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("starts again for someone who asks while it is being cancelled", () =>
  Effect.gen(function* () {
    const folder = yield* newFolder;
    const { url, release, requests } = yield* startServer(program, true);
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    yield* download.start("ana");
    yield* until(download.state, (state) => state._tag === "Downloading" && state.received > 0);
    const cancelling = yield* Effect.forkChild(download.cancel("ana"), { startImmediately: true });
    yield* download.start("ben");
    yield* Fiber.join(cancelling);

    expect((yield* download.state)._tag).toBe("Downloading");
    yield* release;
    expect((yield* until(download.state, ({ _tag }) => _tag !== "Downloading"))._tag).toBe("Ready");
    expect(yield* Ref.get(requests)).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("deletes an older release once a newer one is downloaded", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* newFolder;
    const { url } = yield* startServer(program);
    yield* fs.makeDirectory(join(folder, "1.0.0"));
    yield* fs.writeFileString(join(folder, "1.0.0", "claude"), "Old.");
    const download = yield* claudeCodeDownloader(releaseOf("2.0.0", program), folder, url);

    yield* download.start("ana");
    yield* until(download.state, ({ _tag }) => _tag === "Ready");

    expect(yield* fs.readDirectory(folder)).toEqual(["2.0.0"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const Released = (url: string, release: Release) =>
  Effect.gen(function* () {
    const data = yield* newFolder;
    return ClaudeCode.layer.pipe(
      Layer.provide(ClaudeExecutable.layerDownloaded(release, url)),
      Layer.provide(Layer.succeed(Member, { id: "ana", folder: data })),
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

    const [absent, first, partway, after] = yield* Effect.gen(function* () {
      const claudeCode = yield* ClaudeCode;
      const absent = yield* claudeCode.status;
      const first = yield* claudeCode.startDownload;
      const partway = yield* until(
        claudeCode.status,
        (status) => status._tag === "Downloading" && status.received > 0,
      );
      yield* claudeCode.cancelDownload;
      const after = yield* claudeCode.status;
      yield* release;
      return [absent, first, partway, after] as const;
    }).pipe(Effect.provide(Released(url, releaseOf("2.0.0", program))));

    expect(absent).toEqual({ _tag: "Absent" });
    expect(first).toEqual({ _tag: "Downloading", received: 0, total: null });
    expect(partway).toMatchObject({ _tag: "Downloading", total: expect.any(Number) });
    expect(after).toEqual({ _tag: "Absent" });
  }).pipe(Effect.scoped),
);

it.live("waits for the download when a connected plan needs Claude Code", () =>
  Effect.gen(function* () {
    const { url } = yield* startServer(program);

    const executable = yield* Effect.flatMap(ClaudeCode, ({ executable }) => executable).pipe(
      Effect.provide(Released(url, releaseOf("2.0.0", program))),
    );

    expect(executable).toMatch(/2\.0\.0\/claude$/);
  }).pipe(Effect.scoped),
);

it.live("says when the download failed, and downloads again when asked", () =>
  Effect.gen(function* () {
    const wrong = yield* startServer(new TextEncoder().encode("Something else."));

    const [failed, retried] = yield* Effect.gen(function* () {
      const claudeCode = yield* ClaudeCode;
      yield* claudeCode.startDownload;
      const failed = yield* until(claudeCode.status, ({ _tag }) => _tag !== "Downloading");
      const retried = yield* claudeCode.startDownload;
      yield* until(Ref.get(wrong.requests), (count) => count === 2);
      return [failed, retried] as const;
    }).pipe(Effect.provide(Released(wrong.url, releaseOf("2.0.0", program))));

    expect(failed).toEqual({ _tag: "DownloadFailed" });
    expect(retried).toEqual({ _tag: "Downloading", received: 0, total: null });
    expect(yield* Ref.get(wrong.requests)).toBe(2);
  }).pipe(Effect.scoped),
);
