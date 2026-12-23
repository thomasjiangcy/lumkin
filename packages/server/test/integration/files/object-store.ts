import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer, request as send } from "node:http";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Duration, Effect, FileSystem, Redacted, Schedule } from "effect";

import type { Bucket } from "#files/s3.ts";
import { freePort } from "../../system/lumkin.ts";

export const startObjectStore = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const port = yield* freePort;
  const address = `http://127.0.0.1:${port}`;
  const bucket: Bucket = {
    url: `${address}/family`,
    name: "family",
    region: "us-east-1",
    keyId: "test-key",
    key: Redacted.make("test-secret"),
  };

  mkdirSync(`${folder}/family`);

  const child = spawn(
    "versitygw",
    ["--port", `127.0.0.1:${port}`, "--health", "/health", "--quiet", "posix", folder],
    {
      env: {
        PATH: process.env["PATH"],
        ROOT_ACCESS_KEY: bucket.keyId,
        ROOT_SECRET_KEY: Redacted.value(bucket.key),
      },
      stdio: "ignore",
    },
  );
  const missing = new Promise<never>((_, failed) => {
    child.on("error", () => failed(new Error("versitygw isn't installed. Run mise install.")));
  });
  const closed = new Promise<void>((done) => child.on("close", () => done()));
  const stop = Effect.promise(() => {
    child.kill("SIGKILL");

    return closed;
  });

  yield* Effect.addFinalizer(() => stop);
  yield* Effect.tryPromise(() => fetch(`${address}/health`)).pipe(
    Effect.retry({ times: 500, schedule: Schedule.spaced(Duration.millis(20)) }),
    Effect.raceFirst(Effect.promise(() => missing)),
    Effect.orDie,
  );

  return { address, bucket, folder: `${folder}/family`, stop };
}).pipe(Effect.provide(NodeServices.layer));

type Asked = { readonly method: string; readonly path: string };

export const startBreakableObjectStore = Effect.gen(function* () {
  const store = yield* startObjectStore;
  const breaks: { when: (asked: Asked) => boolean } = { when: () => false };
  const server = createServer((request, response) => {
    const { method = "", url = "" } = request;

    if (breaks.when({ method, path: url })) {
      request.resume();
      response.writeHead(503).end();
      return;
    }
    const onwards = send(
      `${store.address}${url}`,
      { method, headers: request.headers },
      (answer) => {
        response.writeHead(answer.statusCode ?? 500, answer.headers);
        answer.pipe(response);
      },
    );

    onwards.on("error", () => response.destroy());
    request.pipe(onwards);
  });

  yield* Effect.acquireRelease(
    Effect.promise(() => new Promise<void>((done) => server.listen(0, "127.0.0.1", done))),
    () =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );
  const listening = server.address();
  const port = typeof listening === "object" && listening !== null ? listening.port : 0;

  return { ...store, address: `http://127.0.0.1:${port}`, breaks };
});
