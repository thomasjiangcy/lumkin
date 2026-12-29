import { readFile } from "node:fs/promises";
import * as sea from "node:sea";

type Pointer = number;

type Exports = {
  readonly memory: { readonly buffer: ArrayBuffer };
  readonly _initialize: () => void;
  readonly open_video: (size: number) => number;
  readonly is_unknown_codec: (result: number) => number;
  readonly has_no_picture: (result: number) => number;
  readonly codec_name: () => Pointer;
  readonly video_seconds: () => number;
  readonly video_width: () => number;
  readonly video_height: () => number;
  readonly find_frame: (seconds: number) => number;
  readonly frame_seconds: () => number;
  readonly draw_frame: (longest: number) => number;
  readonly drawn: () => Pointer;
};

declare const WebAssembly: {
  readonly compile: (bytes: Uint8Array) => Promise<object>;
  readonly instantiate: (module: object, imports: object) => Promise<{ readonly exports: Exports }>;
  readonly promising: <Args extends ReadonlyArray<unknown>, A>(
    exported: (...args: Args) => A,
  ) => (...args: Args) => Promise<A>;
  readonly Suspending: new <Args extends ReadonlyArray<unknown>, A>(
    imported: (...args: Args) => Promise<A>,
  ) => object;
};

export type Read = (from: number, size: number) => Promise<Uint8Array>;

export class NotAVideo extends Error {}

const unsupported = 52;
const noSystem = () => unsupported;

const wasm = () =>
  sea.isSea()
    ? Promise.resolve(new Uint8Array(sea.getRawAsset("pictures.wasm")))
    : readFile(new URL("./ffmpeg/pictures.wasm", import.meta.url));

export const openVideo = async (size: number, read: Read) => {
  const { exports } = await WebAssembly.instantiate(await WebAssembly.compile(await wasm()), {
    video: {
      read: new WebAssembly.Suspending(async (to: Pointer, most: number, from: number) => {
        const bytes = await read(from, Math.min(most, size - from));
        new Uint8Array(exports.memory.buffer).set(bytes, to);

        return bytes.length;
      }),
    },
    env: { emscripten_notify_memory_growth: () => undefined },
    wasi_snapshot_preview1: {
      clock_time_get: noSystem,
      environ_get: noSystem,
      environ_sizes_get: noSystem,
      fd_close: noSystem,
      fd_fdstat_get: noSystem,
      fd_read: noSystem,
      fd_seek: noSystem,
      fd_write: noSystem,
    },
  });
  const textAt = (at: Pointer) => {
    const bytes = new Uint8Array(exports.memory.buffer, at);

    return new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0)));
  };
  const findFrame = WebAssembly.promising(exports.find_frame);

  exports._initialize();
  const opened = await WebAssembly.promising(exports.open_video)(size);

  if (opened < 0) {
    throw new NotAVideo(
      exports.has_no_picture(opened) === 1
        ? "has no picture in it, only sound"
        : exports.is_unknown_codec(opened) === 1
          ? `is a kind of video that can't be shown (${textAt(exports.codec_name())})`
          : "can't be opened as a video",
    );
  }

  return {
    seconds: exports.video_seconds(),
    width: exports.video_width(),
    height: exports.video_height(),
    frameAt: async (seconds: number) => {
      const found = await findFrame(seconds);

      return found < 0 ? undefined : exports.frame_seconds();
    },
    draw: (longest: number) => {
      const size = exports.draw_frame(longest);
      const at = exports.drawn();

      return size < 0 ? undefined : new Uint8Array(exports.memory.buffer).slice(at, at + size);
    },
  };
};
