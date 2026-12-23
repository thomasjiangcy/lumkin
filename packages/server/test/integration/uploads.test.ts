import { createHash } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { DiskSpare } from "#disk.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { FileStore } from "#files/store.ts";
import * as LocalFiles from "#files/local.ts";
import { MaxUploadBytes } from "#files/uploads.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";

const AnyUpload = SignedInAsOwner.pipe(
  Layer.provideMerge(
    ServerForOne.pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(
        Layer.mergeAll(
          inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
          inProcess,
          toListeners,
          toWorkers,
        ),
      ),
    ),
  ),
);

const TestServer = AnyUpload.pipe(Layer.provide(Layer.succeed(MaxUploadBytes, 10)));

const encode = (text: string) => new TextEncoder().encode(text);

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const upload = (text: string, mediaType: string) =>
  HttpClientRequest.post("/files").pipe(
    HttpClientRequest.bodyUint8Array(encode(text), mediaType),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body })),
    ),
  );

const post = (url: string, body: unknown) =>
  HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const stored = (hash: string) =>
  Effect.gen(function* () {
    const store = yield* FileStore;
    const chunks = yield* Stream.runCollect(Stream.decodeText(store.get(hash)));

    return chunks.join("");
  });

it.live("keeps an upload, once, with the media type it was first sent as", () =>
  Effect.gen(function* () {
    const hash = sha256("a picture");
    const expected = { hash, mediaType: "image/png", size: 9 };

    expect(yield* upload("a picture", "image/png")).toEqual({ status: 201, body: expected });
    expect(yield* upload("a picture", "text/plain")).toEqual({ status: 201, body: expected });
    expect(yield* stored(hash)).toBe("a picture");
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses an upload over the limit, and keeps none of it", () =>
  Effect.gen(function* () {
    expect(yield* upload("eleven char", "text/plain")).toEqual({
      status: 413,
      body: { _tag: "TooLarge", maxBytes: 10 },
    });
    expect(yield* Effect.flip(stored(sha256("eleven char")))).toMatchObject({
      reason: "NotFound",
    });
  }).pipe(Effect.provide(TestServer)),
);

it.live("says when the disk has no room for an upload", () =>
  Effect.gen(function* () {
    expect(yield* upload("a picture", "image/png")).toEqual({
      status: 507,
      body: { _tag: "NoRoom" },
    });
  }).pipe(
    Effect.provide(
      TestServer.pipe(Layer.provide(Layer.succeed(DiskSpare, Number.MAX_SAFE_INTEGER))),
    ),
  ),
);

it.live("refuses more than 1 MB of anything but an upload", () =>
  Effect.gen(function* () {
    const big = "a".repeat(1024 ** 2 + 1);
    const message = { content: [{ type: "text", text: big }] };

    expect((yield* post("/setup/options", { token: big })).status).toBe(413);
    expect((yield* post("/threads/main/messages", message)).status).toBe(413);
    expect((yield* upload(big, "text/plain")).status).toBe(201);
  }).pipe(Effect.provide(AnyUpload)),
);

it.live("fills in an uploaded file's media type and size in a message", () =>
  Effect.gen(function* () {
    const { body } = yield* upload("a picture", "image/png");
    const file = { type: "file", hash: sha256("a picture"), name: "cat.png" };
    const sent = yield* post("/threads/main/messages", {
      content: [{ type: "text", text: "Look." }, file],
    });

    expect(body).toMatchObject({ hash: file.hash });
    expect(sent.status).toBe(202);

    const read = yield* HttpClient.get("/threads/main/events");
    expect(yield* read.json).toMatchObject({
      waiting: [
        {
          content: [
            { type: "text", text: "Look." },
            { ...file, mediaType: "image/png", size: 9 },
          ],
        },
      ],
    });
  }).pipe(Effect.provide(TestServer)),
);

const download = (path: string) =>
  HttpClient.get(path).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (body) => ({
        status: response.status,
        body,
        type: response.headers["content-type"],
        disposition: response.headers["content-disposition"],
        policy: response.headers["content-security-policy"],
        sniff: response.headers["x-content-type-options"],
      })),
    ),
  );

it.live("gives a file back, showing only pictures in place and sandboxed", () =>
  Effect.gen(function* () {
    yield* upload("a picture", "image/png");
    yield* upload("<script>", "text/html");

    expect(yield* download(`/files/${sha256("a picture")}`)).toEqual({
      status: 200,
      body: "a picture",
      type: "image/png",
      disposition: "inline",
      policy: "sandbox; default-src 'none'",
      sniff: "nosniff",
    });
    expect(yield* download(`/files/${sha256("<script>")}?name=page%20one.html`)).toMatchObject({
      status: 200,
      body: "<script>",
      type: "text/html",
      disposition: "attachment; filename*=UTF-8''page%20one.html",
      policy: "sandbox; default-src 'none'",
    });
    expect((yield* download(`/files/${sha256("never sent")}`)).status).toBe(404);
  }).pipe(Effect.provide(TestServer)),
);

const part = (hash: string, range: string) =>
  HttpClientRequest.get(`/files/${hash}`).pipe(
    HttpClientRequest.setHeaders({ range, connection: "close" }),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.text, (body) => ({
        status: response.status,
        body,
        range: response.headers["content-range"],
        length: response.headers["content-length"],
      })),
    ),
  );

it.live("gives back the part of a file that's asked for", () =>
  Effect.gen(function* () {
    yield* upload("0123456789", "audio/ogg");
    const hash = sha256("0123456789");
    const partly = (body: string, range: string) => ({
      status: 206,
      body,
      range: `bytes ${range}/10`,
      length: String(body.length),
    });
    const whole = { status: 200, body: "0123456789", range: undefined, length: "10" };

    expect(yield* part(hash, "bytes=0-1")).toEqual(partly("01", "0-1"));
    expect(yield* part(hash, "bytes=4-")).toEqual(partly("456789", "4-9"));
    expect(yield* part(hash, "bytes=8-50")).toEqual(partly("89", "8-9"));
    expect(yield* part(hash, "bytes=-3")).toEqual(partly("789", "7-9"));

    for (const range of ["bytes=10-", "bytes=5-2", "bytes=-", "bytes=-0", "bytes=0-1,4-5"]) {
      expect(yield* part(hash, range)).toEqual(whole);
    }
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses a message with more than ten files", () =>
  Effect.gen(function* () {
    yield* upload("a picture", "image/png");
    const file = { type: "file", hash: sha256("a picture") };

    expect((yield* post("/threads/main/messages", { content: Array(10).fill(file) })).status).toBe(
      202,
    );
    expect((yield* post("/threads/main/messages", { content: Array(11).fill(file) })).status).toBe(
      400,
    );
  }).pipe(Effect.provide(TestServer)),
);
