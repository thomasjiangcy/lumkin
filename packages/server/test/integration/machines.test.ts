import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout } from "node:timers/promises";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { HttpServer } from "effect/http";
import { Socket } from "effect/socket";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { answer, newKey } from "#machines/keys.ts";
import { IdentityFile, identityFile } from "#machines/identity.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { FromLumkin, FromMachine, type Hello, over, path } from "#machines/protocol.ts";
import { Server } from "#server.ts";
import { version } from "#version.ts";
import { freePort, runUntil } from "../system/lumkin.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

const TestServer = Server.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provideMerge(
    Layer.mergeAll(
      inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
      inProcess,
      toListeners,
      toWorkers,
      NodeSocket.layerWebSocketConstructor,
      JoinCodes.layerMemory,
    ),
  ),
  Layer.provideMerge(TestClock.layer()),
);

const newJoinCode = Effect.flatMap(JoinCodes, ({ issue }) => issue);

const open = Effect.gen(function* () {
  const { address } = yield* HttpServer.HttpServer;
  const port = address._tag === "InetAddressV4" ? address.port : 0;
  const socket = yield* Socket.makeWebSocket(`ws://127.0.0.1:${port}${path}`);

  return yield* over(socket, FromLumkin, FromMachine);
});

const facts = { version, os: "linux", osVersion: "Debian 13", arch: "x64" } as const;

const greet = Effect.fnUntraced(function* (
  key: string,
  hello: Partial<Pick<typeof Hello.Type, "facts" | "join">> = {},
  origin = "http://localhost",
) {
  const { receive, send } = yield* open;
  const [first] = yield* receive;
  const challenge = first.type === "challenge" ? first.challenge : "";

  yield* send({ type: "hello", ...answer(key, origin, challenge), facts, ...hello });

  const [admission] = yield* receive;

  return { admission, receive, send };
});

const join = (key: string, code: string, about: typeof Hello.Type.facts = facts) =>
  greet(key, { facts: about, join: { code, hostName: "optiplex" } });

const machines = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly lastSeenAt: number }>`
    select name, os, os_version as osVersion, arch, version, last_seen_at as lastSeenAt
    from machines order by id
  `;
});

it.live("joins a machine once per code, and gives a second one its own name", () =>
  Effect.gen(function* () {
    const first = yield* newJoinCode;
    const second = yield* newJoinCode;
    const expired = yield* newJoinCode;

    expect((yield* join(newKey(), first.code)).admission).toEqual({
      type: "welcome",
      name: "optiplex",
    });
    expect((yield* join(newKey(), first.code)).admission).toEqual({
      type: "refused",
      reason: "code",
    });
    expect((yield* join(newKey(), second.code.toLowerCase())).admission).toEqual({
      type: "welcome",
      name: "optiplex 2",
    });

    yield* TestClock.adjust("10 minutes");

    expect((yield* join(newKey(), expired.code)).admission).toEqual({
      type: "refused",
      reason: "code",
    });
    expect(yield* machines).toMatchObject([
      { name: "optiplex", ...facts },
      { name: "optiplex 2", ...facts },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("knows a machine by its key, and keeps what it last said about itself", () =>
  Effect.gen(function* () {
    const key = newKey();
    yield* join(key, (yield* newJoinCode).code);

    const upgraded = { ...facts, osVersion: "Debian 14" };
    expect((yield* greet(key, { facts: upgraded })).admission).toEqual({
      type: "welcome",
      name: "optiplex",
    });
    expect(yield* machines).toMatchObject([{ name: "optiplex", osVersion: "Debian 14" }]);

    expect((yield* greet(newKey())).admission).toEqual({ type: "refused", reason: "unknown" });
    expect((yield* greet(key, {}, "https://elsewhere.example.com")).admission).toEqual({
      type: "refused",
      reason: "signature",
    });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("doesn't take another challenge's answer", () =>
  Effect.gen(function* () {
    const { receive, send } = yield* open;
    yield* receive;
    const old = answer(newKey(), "http://localhost", randomBytes(32).toString("base64url"));
    yield* send({ type: "hello", ...old, facts });

    expect(yield* receive).toEqual([{ type: "refused", reason: "signature" }]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("tells a machine on another release which one to get, and leaves its code usable", () =>
  Effect.gen(function* () {
    const key = newKey();
    const { code } = yield* newJoinCode;
    const old = { ...facts, version: "0.0.1" };

    expect((yield* join(key, code, old)).admission).toEqual({ type: "update", version });
    expect(yield* machines).toEqual([]);
    expect((yield* join(key, code)).admission).toMatchObject({ type: "welcome" });
    expect((yield* greet(key, { facts: old })).admission).toEqual({ type: "update", version });
    expect(yield* machines).toMatchObject([{ version: "0.0.1" }]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("keeps only a machine's newest connection", () =>
  Effect.gen(function* () {
    const key = newKey();
    const before = yield* join(key, (yield* newJoinCode).code);
    const after = yield* greet(key);

    expect(after.admission).toMatchObject({ type: "welcome" });
    expect(yield* before.receive).toEqual([{ type: "replaced" }]);
    expect(yield* Effect.flip(before.receive)).toMatchObject({ _tag: "Dropped" });
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const passing = Effect.forever(
  Effect.andThen(
    TestClock.adjust("1 second"),
    Effect.promise(() => setTimeout(2)),
  ),
);

it.live("pings a machine, and lets go of one that stops answering", () =>
  Effect.gen(function* () {
    const { receive, send } = yield* join(newKey(), (yield* newJoinCode).code);

    for (let answered = 0; answered < 4; answered++) {
      expect(yield* Effect.raceFirst(receive, passing)).toEqual([{ type: "ping" }]);
      yield* send({ type: "pong" });
    }

    const joined = yield* machines;
    yield* Effect.raceFirst(Effect.ignore(Effect.forever(receive)), passing);
    const left = yield* machines;

    expect(joined[0]?.lastSeenAt).toBe(0);
    expect(left[0]?.lastSeenAt).toBeGreaterThanOrEqual(100_000);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const serverOn = (port: number, url: string) =>
  Server.pipe(
    Layer.provideMerge(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" })),
    Layer.provideMerge(
      Layer.mergeAll(
        inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer), url),
        inProcess,
        toListeners,
        toWorkers,
        JoinCodes.layerMemory,
      ),
    ),
  );

it.live("joins with the command, and keeps a key only its user can read", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const url = `http://localhost:${port}`;

    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const { code } = yield* newJoinCode;
      const joining = yield* runUntil(["node", "join", url, code], { HOME: home });

      yield* joining.says(`Joined ${url} as `);
      expect(yield* joining.stop).toBe(0);

      const file = identityFile(home);
      const { address, privateKey } = yield* Effect.flatMap(
        fs.readFileString(file),
        Schema.decodeEffect(IdentityFile),
      );
      expect(address).toBe(url);
      expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
      expect(answer(privateKey, url, "").publicKey).toHaveLength(43);
      expect(yield* machines).toMatchObject([
        { os: process.platform === "darwin" ? "macos" : "linux", arch: process.arch, version },
      ]);
    }).pipe(Effect.provide(serverOn(port, url)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
