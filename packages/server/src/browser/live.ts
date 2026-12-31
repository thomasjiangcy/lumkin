import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";

import {
  Deferred,
  Duration,
  Effect,
  Option,
  Queue,
  RcRef,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";

import type { FromBrowser, FromWatcher, LivePage } from "@lumkin/api/live.ts";
import { runProgram, Stopped } from "#programs.ts";

const port = 6901;
const longestStarting = Duration.seconds(10);
const betweenLooks = Duration.millis(50);
const video = 1;

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        t: Schema.Literal("hello"),
        w: Schema.Int,
        h: Schema.Int,
        stripes: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
      }),
      Schema.Struct({ t: Schema.Literal("ping"), s: Schema.Finite }),
    ]),
  ),
);

const read = (message: string): FromBrowser | undefined => {
  const said = Option.getOrUndefined(decode(message));

  switch (said?.t) {
    case "hello":
      return {
        type: "screen",
        width: said.w,
        height: said.h,
        tops: said.stripes.map(([top]) => top),
      };
    case "ping":
      return { type: "ping", sent: said.s };
    default:
      return undefined;
  }
};

const command = (message: FromWatcher) => {
  switch (message.type) {
    case "drew":
      return `a,${message.frame}`;
    case "start-over":
      return "kf";
    case "pong":
      return `po,${message.sent}`;
    case "show":
      return `v,${message.on ? 1 : 0}`;
  }
};

const startVoxl = Effect.fnUntraced(function* (voxl: string, display: string) {
  const password = randomBytes(18).toString("base64url");
  const { stopped } = yield* runProgram(() =>
    spawn(
      voxl,
      [
        "--addr=127.0.0.1",
        `--port=${port}`,
        "--read-only=true",
        "--audio-enabled=false",
        "--file-transfers=none",
        "--enable-clipboard=false",
      ],
      {
        env: { ...process.env, DISPLAY: display, RUST_LOG: "warn", VOXL_PASSWORD: password },
        stdio: ["ignore", "ignore", "inherit"],
      },
    ),
  );

  yield* Effect.tryPromise(() => fetch(`http://127.0.0.1:${port}/healthz`)).pipe(
    Effect.map(({ ok }) => ok),
    Effect.orElseSucceed(() => false),
    Effect.delay(betweenLooks),
    Effect.repeat({ until: (isUp) => isUp }),
    Effect.timeoutOrElse({
      duration: longestStarting,
      orElse: () => Effect.fail(new Stopped({ message: "The live view took too long to start." })),
    }),
    Effect.raceFirst(Deferred.await(stopped)),
  );

  return { headers: { authorization: `Bearer ${password}` } };
});

export const liveView = Effect.fnUntraced(function* ({
  voxl,
  display,
}: {
  readonly voxl?: string;
  readonly display?: string;
}) {
  const watchable = voxl !== undefined && display !== undefined && existsSync(voxl);
  const page = yield* SubscriptionRef.make<LivePage>({
    type: "page",
    address: null,
    doing: null,
    at: null,
  });
  const running = yield* RcRef.make({
    acquire: watchable
      ? startVoxl(voxl, display)
      : Effect.fail(new Stopped({ message: "There's nothing to watch." })),
  });
  const watching = new Map<string, WebSocket>();

  const picture = (id: string) =>
    Stream.callback<Uint8Array | FromBrowser, Stopped>((queue) =>
      Effect.gen(function* () {
        const { headers } = yield* RcRef.get(running);

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });

            socket.binaryType = "arraybuffer";
            socket.addEventListener("open", () => socket.send(command({ type: "show", on: true })));
            socket.addEventListener("message", ({ data }) => {
              const shown = typeof data === "string" ? read(data) : new Uint8Array(data);

              if (shown !== undefined && (!(shown instanceof Uint8Array) || shown[0] === video)) {
                Queue.offerUnsafe(queue, shown);
              }
            });
            socket.addEventListener("close", () => Queue.endUnsafe(queue));
            watching.set(id, socket);

            return socket;
          }),
          (socket) =>
            Effect.sync(() => {
              watching.delete(id);
              socket.close();
            }),
        );
      }),
    );

  return {
    watchable,
    isWatched: () => watching.size > 0,
    show: (change: Partial<Omit<LivePage, "type">>) =>
      SubscriptionRef.update(page, (before) => ({ ...before, ...change })),
    watch: (id: string) =>
      Stream.merge(picture(id), SubscriptionRef.changes(page), { haltStrategy: "left" }),
    tell: (id: string, message: FromWatcher) =>
      Effect.sync(() => {
        const socket = watching.get(id);

        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(command(message));
        }
      }),
  };
});

export type LiveView = Effect.Success<ReturnType<typeof liveView>>;
