import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Layer, type PlatformError, Queue } from "effect";
import { Socket } from "effect/socket";

import { answerLumkin, type Ending } from "#machines/calls.ts";
import { answer } from "#machines/keys.ts";
import { FromLumkin, FromMachine, type Hello, over, path } from "#machines/protocol.ts";
import type { Wanted } from "#downloads.ts";
import { LumkinBase } from "#sandbox/lumkin-base.ts";
import { Sandboxes } from "#sandbox/sandboxes.ts";
import { version } from "#version.ts";
import { putLumkinInside } from "./sandbox-setup.ts";

export const facts = { version, os: "linux", osVersion: "Debian 13", arch: "x64" } as const;

export const connectTo = Effect.fnUntraced(function* (address: string) {
  return yield* over(yield* Socket.makeWebSocket(`${address}${path}`), FromLumkin, FromMachine);
});

type Connected = Effect.Success<ReturnType<typeof connectTo>>;

export const sayHello = Effect.fnUntraced(function* (
  { receive, send }: Connected,
  key: string,
  about: Partial<Pick<typeof Hello.Type, "facts" | "join">>,
  origin: string,
) {
  const first = yield* receive;
  const challenge = first.type === "challenge" ? first.challenge : "";

  yield* send({ type: "hello", ...answer(key, origin, challenge), facts, ...about });
});

export const setUpWith = (smolvm: Wanted | undefined) =>
  Layer.effectDiscard(Effect.flatMap(LumkinBase, ({ keepReady }) => keepReady)).pipe(
    Layer.provideMerge(
      Layer.unwrap(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const folder = join(yield* fs.makeTempDirectoryScoped(), "sandbox");

          yield* putLumkinInside(folder);

          return Layer.provideMerge(
            Sandboxes.layerIn(folder),
            LumkinBase.layerFrom(folder, smolvm),
          );
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

export const hearing = Effect.fnUntraced(function* (
  { calls }: Connected,
  base: Layer.Layer<LumkinBase | Sandboxes, PlatformError.PlatformError> = setUpWith(undefined),
) {
  const told = yield* Queue.unbounded<Ending>();

  return {
    answering: answerLumkin(calls, { leave: (why) => Queue.offer(told, why) }).pipe(
      Effect.provide(base),
    ),
    told: Queue.take(told),
  };
});

export const greetAt = Effect.fnUntraced(function* (
  address: string,
  key: string,
  about: Partial<Pick<typeof Hello.Type, "facts" | "join">>,
  origin: string,
) {
  const connection = yield* connectTo(address);
  yield* sayHello(connection, key, about, origin);

  return { ...connection, ...(yield* hearing(connection)), admission: yield* connection.receive };
});
