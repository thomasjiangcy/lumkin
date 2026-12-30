import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { TestClock } from "effect/testing";

import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { openAsk } from "#thread/asks.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import type { Hello } from "#machines/protocol.ts";
import { inNewDataDirectory, main, ServerDatabase } from "./new-database.ts";
import { connectTo, facts, greetAt } from "./machine-client.ts";
import { ServerForOne } from "./one-person.ts";

export const TestServer = ServerForOne.pipe(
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

const ben = "00000000-0000-4000-8000-000000000004";

export const showCard = (toolCallId: string) => openAsk(main, toolCallId, { kind: "machine" });

export const newJoinCode = Effect.gen(function* () {
  const toolCallId = randomBytes(4).toString("hex");
  const { codeFor } = yield* JoinCodes;

  yield* showCard(toolCallId);

  return {
    toolCallId,
    ...(yield* codeFor({
      memberId: yield* operatorId,
      threadId: main,
      toolCallId,
    })),
  };
});

export const address = Effect.gen(function* () {
  const { address } = yield* HttpServer.HttpServer;

  return `ws://127.0.0.1:${address._tag === "InetAddressV4" ? address.port : 0}`;
});

export const open = Effect.flatMap(address, connectTo);

export const greet = Effect.fnUntraced(function* (
  key: string,
  about: Parameters<typeof greetAt>[2] = {},
  origin = "http://localhost",
) {
  return yield* greetAt(yield* address, key, about, origin);
});

export const join = (key: string, code: string, about: typeof Hello.Type.facts = facts) =>
  greet(key, { facts: about, join: { code, hostName: "optiplex" } });

export const machines = Effect.gen(function* () {
  const control = yield* Control;

  return yield* control<{ readonly id: string; readonly lastSeenAt: number }>`
    select id, name, os, os_version as osVersion, arch, version, last_seen_at as lastSeenAt
    from machines order by rowid
  `;
});

export const asBen = Effect.gen(function* () {
  const control = yield* Control;
  const folder = yield* Effect.map(Member, ({ folder }) => folder);

  yield* control`update members set name = 'Ana' where operator = 1`;
  yield* control`insert into members ${control.insert({ id: ben, name: "Ben", created_at: 0 })}`;

  return Effect.provideService(Member, { id: ben, folder });
});

export const passing = Effect.andThen(
  TestClock.adjust("1 second"),
  Effect.promise(() => setTimeout(2)),
);
