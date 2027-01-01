import { Mount } from "@effect/ui";
import { Context, Effect, Layer, Option, Queue, Schedule, Schema, Stream } from "effect";

import {
  type FromWatcher,
  LiveFields,
  LivePage,
  LiveScreen,
  LiveWorking,
  pageClosed,
  Reopening,
  ToWatcher,
} from "@lumkin/api/live.ts";

import { ThreadId } from "#queries/read-thread.ts";
import { framesOnto } from "./frames.ts";

export const Heard = Schema.Union([
  LivePage,
  LiveScreen,
  LiveFields,
  LiveWorking,
  Reopening,
  Schema.Struct({ type: Schema.Literals(["drew", "lost", "closed"]) }),
]);

const read = Schema.decodeUnknownOption(Schema.fromJsonString(ToWatcher));

type Tell = (message: FromWatcher) => void;

const watch = (
  thread: typeof ThreadId.Type,
  canvas: HTMLCanvasElement,
  connected: (tell: Tell) => void,
) =>
  Stream.callback<typeof Heard.Type>(
    Effect.fnUntraced(function* (queue) {
      const context = canvas.getContext("2d", { alpha: false, desynchronized: true });
      const address = `${location.origin.replace(/^http/, "ws")}/threads/${thread}/browser`;
      const say = (heard: typeof Heard.Type) => Queue.offerUnsafe(queue, heard);

      const watching = Effect.callback<number>((resume) => {
        const socket = new WebSocket(address);
        let hasDrawn = false;
        const tell = (message: FromWatcher) => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message));
          }
        };
        const frames = framesOnto((picture, top) => {
          context?.drawImage(picture, 0, top);
          if (!hasDrawn) {
            hasDrawn = true;
            say({ type: "drew" });
          }
        }, tell);
        const showOrHide = () => {
          frames.clear();
          tell({ type: "show", on: !document.hidden });
        };

        connected(tell);
        socket.binaryType = "arraybuffer";
        socket.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) => {
          if (typeof data !== "string") {
            return frames.take(new Uint8Array(data));
          }
          const message = Option.getOrUndefined(read(data));

          if (message === undefined) {
            return;
          }
          if (message.type === "ping") {
            tell({ type: "pong", sent: message.sent });
            return document.hidden ? undefined : frames.check();
          }
          if (message.type === "screen") {
            if (canvas.width !== message.width || canvas.height !== message.height) {
              hasDrawn = false;
              canvas.width = message.width;
              canvas.height = message.height;
            }
            frames.screen(message.tops);
          }
          say(message);
        });
        socket.addEventListener("close", ({ code }) => resume(Effect.succeed(code)));
        document.addEventListener("visibilitychange", showOrHide);

        return Effect.sync(() => {
          document.removeEventListener("visibilitychange", showOrHide);
          frames.clear();
          socket.close();
        });
      });

      yield* watching.pipe(
        Effect.tap((code) =>
          Effect.sync(() => say({ type: code === pageClosed ? "closed" : "lost" })),
        ),
        Effect.repeat({
          until: (code) => code === pageClosed,
          schedule: Schedule.spaced("1 second"),
        }),
      );
    }),
  );

export class LiveBrowser extends Context.Service<
  LiveBrowser,
  {
    readonly watch: (
      thread: typeof ThreadId.Type,
      canvas: HTMLCanvasElement,
    ) => Stream.Stream<typeof Heard.Type>;
    readonly tell: Tell;
  }
>()("web/LiveBrowser") {
  static readonly layer = Layer.sync(LiveBrowser, () => {
    let tell: Tell = () => {};

    return {
      watch: (thread, canvas) =>
        watch(thread, canvas, (connected) => {
          tell = connected;
        }),
      tell: (message) => tell(message),
    };
  });
}

export const WatchBrowser = Mount.makeStream(
  "WatchBrowser",
  { args: { thread: ThreadId } },
  (canvas: HTMLCanvasElement, { thread }) =>
    Stream.unwrap(Effect.map(LiveBrowser, ({ watch }) => watch(thread, canvas))),
);
