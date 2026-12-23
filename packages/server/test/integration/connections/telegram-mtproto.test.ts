import { createServer, type Socket } from "node:net";

import { expect, it } from "@effect/vitest";
import { Duration, Effect, Option, Redacted, Schedule } from "effect";

import { NodeCrypto } from "#connections/mtcute-on-node.ts";
import { Mtproto } from "#connections/telegram-mtproto.ts";
import { appKey } from "./telegram-app.ts";

const hex = (text: string) => new Uint8Array(Buffer.from(text, "hex"));

const silentServer = Effect.acquireRelease(
  Effect.promise(async () => {
    const sockets = new Set<Socket>();
    let heard = 0;
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("data", ({ length }) => {
        heard += length;
      });
      socket.on("error", () => undefined);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();

    return {
      server,
      sockets,
      heard: () => heard,
      port: typeof address === "object" && address !== null ? address.port : 0,
    };
  }),
  ({ server, sockets }) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          for (const socket of sockets) {
            socket.destroy();
          }
          server.close(() => resolve());
        }),
    ),
);

it.live("decrypts what Telegram's cipher encrypts", () =>
  Effect.gen(function* () {
    const crypto = new NodeCrypto();
    yield* Effect.promise(() => crypto.initialize());
    const cipher = crypto.createAesIge(
      hex("5468697320697320616e20696d706c656d656e746174696f6e206f6620494745"),
      hex("206d6f646520666f72204f70656e53534c2e2049742069732077726974746572"),
    );
    const plain = new Uint8Array(64).fill(9);
    const encrypted = cipher.encrypt(plain);

    expect(Buffer.from(encrypted).equals(plain)).toBe(false);
    expect(Buffer.from(cipher.decrypt(encrypted)).equals(plain)).toBe(true);
    expect(crypto.gzip(crypto.randomBytes(500), 100)).toBeNull();
    const zipped = crypto.gzip(new Uint8Array(500), 100);
    expect(zipped === null ? null : crypto.inflate(zipped, 1000).length).toBe(500);
  }),
);

it.live("speaks to Telegram's address, and hangs up when Lumkin stops waiting", () =>
  Effect.gen(function* () {
    const { port, sockets, heard } = yield* silentServer;
    const dc = { id: 2, ipAddress: "127.0.0.1", port };

    const answer = yield* Effect.flatMap(Mtproto, ({ signIn }) =>
      signIn(appKey, Redacted.make("123:fake")),
    ).pipe(
      Effect.timeoutOption(Duration.seconds(1)),
      Effect.provide(Mtproto.layerAt({ main: dc, media: dc })),
    );

    expect(answer).toEqual(Option.none());
    expect(heard()).toBeGreaterThan(0);
    yield* Effect.sync(() => sockets.size).pipe(
      Effect.filterOrFail((open) => open === 0),
      Effect.retry(Schedule.spaced(Duration.millis(20))),
      Effect.timeout(Duration.seconds(5)),
    );
  }).pipe(Effect.scoped),
);
