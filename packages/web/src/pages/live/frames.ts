import type { FromWatcher } from "@lumkin/api/live.ts";

import { frameOrder } from "./frame-order.ts";
import { codecIn, readVideo } from "./video-message.ts";

type Band = {
  readonly decoder: VideoDecoder;
  readonly codec: string;
  readonly frames: Map<number, number>;
  fed: number;
};

export const framesOnto = (
  draw: (picture: VideoFrame, top: number) => void,
  tell: (message: FromWatcher) => void,
) => {
  let tops: ReadonlyArray<number> = [];
  const order = frameOrder<VideoFrame>();
  const bands = new Map<number, Band>();

  const clear = () => {
    for (const { decoder } of bands.values()) {
      if (decoder.state !== "closed") {
        decoder.close();
      }
    }
    bands.clear();
    order.clear(tops.length).forEach((picture) => picture.close());
  };

  const present = () => {
    for (const { frame, parts } of order.ready()) {
      for (const { band, picture } of parts) {
        draw(picture, tops[band] ?? 0);
        picture.close();
      }
      tell({ type: "drew", frame });
    }
  };

  const startBand = (at: number, codec: string) => {
    const frames = new Map<number, number>();
    const decoder = new VideoDecoder({
      output: (picture) => {
        const frame = frames.get(picture.timestamp) ?? -1;

        frames.delete(picture.timestamp);
        if (!order.decoded(frame, at, picture)) {
          picture.close();
        }
        present();
      },
      error: clear,
    });
    const band: Band = { decoder, codec, frames, fed: 0 };

    decoder.configure({ codec, optimizeForLatency: true });
    bands.set(at, band);

    return band;
  };

  const bandFor = (at: number, isWhole: boolean, data: Uint8Array) => {
    const band = bands.get(at);

    if (!isWhole) {
      return band;
    }
    const codec = codecIn(data);

    if (band?.codec === codec) {
      return band;
    }
    band?.decoder.close();

    return startBand(at, codec);
  };

  return {
    clear,
    screen: (bandTops: ReadonlyArray<number>) => {
      tops = bandTops;
      clear();
    },
    take: (message: Uint8Array<ArrayBuffer>) => {
      const { isWhole, frame, band: at, bands: count, data } = readVideo(message);

      order.expect(frame, count);
      try {
        const band = bandFor(at, isWhole, data);

        if (band === undefined) {
          order.passOver(frame);
          return present();
        }
        const timestamp = ++band.fed;

        band.frames.set(timestamp, frame);
        band.decoder.decode(
          new EncodedVideoChunk({ type: isWhole ? "key" : "delta", timestamp, data }),
        );
      } catch {
        clear();
      }
    },
    check: () => {
      if (order.isStuck()) {
        tell({ type: "start-over" });
      }
    },
  };
};
