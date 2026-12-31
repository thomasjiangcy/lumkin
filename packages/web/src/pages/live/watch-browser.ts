import { Mount } from "@effect/ui";
import { Context, Effect, Layer, Option, Queue, Schedule, Schema, Stream } from "effect";

import {
  type FromWatcher,
  LivePage,
  LiveScreen,
  LiveWorking,
  pageClosed,
  ToWatcher,
} from "@lumkin/api/live.ts";

import { ThreadId } from "#queries/read-thread.ts";
import { framesOnto } from "./frames.ts";

export const Heard = Schema.Union([
  LivePage,
  LiveScreen,
  LiveWorking,
  Schema.Struct({ type: Schema.Literals(["drew", "lost", "closed"]) }),
]);

const read = Schema.decodeUnknownOption(Schema.fromJsonString(ToWatcher));

const watch = (thread: typeof ThreadId.Type, canvas: HTMLCanvasElement) =>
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

export class LiveBrowser extends Context.Service<LiveBrowser, { readonly watch: typeof watch }>()(
  "web/LiveBrowser",
) {
  static readonly layer = Layer.succeed(LiveBrowser, { watch });
}

export const WatchBrowser = Mount.makeStream(
  "WatchBrowser",
  { args: { thread: ThreadId } },
  (canvas: HTMLCanvasElement, { thread }) =>
    Stream.unwrap(Effect.map(LiveBrowser, ({ watch }) => watch(thread, canvas))),
);
