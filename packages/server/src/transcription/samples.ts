import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import * as sea from "node:sea";

import LibAV from "@moq/libav";
import factory from "@moq/libav/factory";
import { Effect, Option, Sink, Stream } from "effect";
import { AudioSampleSink, EncodedPacketSink, type InputAudioTrack } from "mediabunny";
import { MPEGDecoder } from "mpg123-decoder";

import { attempt, openSound, SoundError } from "./sound.ts";
import type { Recording } from "./transcription.ts";

export const sampleRate = 16_000;

declare const WebAssembly: {
  readonly compile: (bytes: Uint8Array) => Promise<object>;
  readonly Instance: new (module: object, imports: object) => object;
};

const packetsAtOnce = 500;
const framesAtOnce = 500;
const mono = 4;

const wasm = () =>
  sea.isSea()
    ? Promise.resolve(new Uint8Array(sea.getRawAsset("libav.wasm")))
    : readFile(createRequire(import.meta.url).resolve("@moq/libav/libav.wasm"));

const libav = Effect.acquireRelease(
  attempt(async () => {
    const module = await WebAssembly.compile(await wasm());
    const library = await LibAV.LibAV({
      noworker: true,
      factory: (options: object) =>
        factory({
          ...options,
          instantiateWasm: (imports: object, ready: (instance: object) => void) =>
            ready(new WebAssembly.Instance(module, imports)),
        }),
    });

    await library.av_log_set_level(library.AV_LOG_QUIET);

    return library;
  }),
  (library) => Effect.sync(() => library.terminate()),
);

type Library = Effect.Success<typeof libav>;
type Frame = Awaited<ReturnType<Library["ff_decode_multi"]>>[number];

const mixed = (channels: ReadonlyArray<Float32Array>) =>
  (channels[0] ?? new Float32Array()).map(
    (_, at) => channels.reduce((sum, channel) => sum + (channel[at] ?? 0), 0) / channels.length,
  );

const frameOf = (
  library: Library,
  channels: ReadonlyArray<Float32Array>,
  rate: number,
  pts: number,
): Frame => {
  const samples = mixed(channels);

  return {
    data: samples,
    format: library.AV_SAMPLE_FMT_FLT,
    sample_rate: rate,
    channels: 1,
    channel_layout: mono,
    nb_samples: samples.length,
    pts,
    ptshi: 0,
  };
};

const packetsIn = (track: InputAudioTrack) =>
  Stream.fromAsyncIterable(
    new EncodedPacketSink(track).packets(),
    (cause) => new SoundError({ cause }),
  ).pipe(Stream.grouped(packetsAtOnce));

const compressed = Effect.fn("samples.compressed")(function* (
  library: Library,
  track: InputAudioTrack,
  decoder: string,
) {
  const config = yield* attempt(() => track.getDecoderConfig());

  if (config === null) {
    return yield* new SoundError({ cause: "It doesn't say how it was made" });
  }

  const { description, numberOfChannels, sampleRate: rate } = config;
  const [, context, packet, frame] = yield* attempt(() =>
    library.ff_init_decoder(decoder, {
      codecpar: {
        codec_type: library.AVMEDIA_TYPE_AUDIO,
        codec_id: 0,
        format: library.AV_SAMPLE_FMT_FLTP,
        sample_rate: rate,
        channels: numberOfChannels,
        ...(description !== undefined && {
          extradata: ArrayBuffer.isView(description)
            ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
            : new Uint8Array(description),
        }),
      },
      time_base: [1, rate],
    }),
  );
  const decode = (packets: ReadonlyArray<{ data: Uint8Array; timestamp: number }>, fin: boolean) =>
    attempt(() =>
      library.ff_decode_multi(
        context,
        packet,
        frame,
        packets.map(({ data, timestamp }) => ({
          data,
          pts: Math.round(timestamp * rate),
          ptshi: 0,
        })),
        { fin, ignoreErrors: true },
      ),
    );

  return packetsIn(track).pipe(
    Stream.mapEffect((packets) => decode(packets, false)),
    Stream.concat(Stream.fromEffect(Effect.suspend(() => decode([], true)))),
  );
});

const mpeg = Effect.fn("samples.mpeg")(function* (library: Library, track: InputAudioTrack) {
  const decoder = yield* Effect.acquireRelease(
    attempt(async () => {
      const decoder = new MPEGDecoder();
      await decoder.ready;
      return decoder;
    }),
    (decoder) => Effect.sync(() => decoder.free()),
  );
  let decoded = 0;

  return packetsIn(track).pipe(
    Stream.map((packets) => {
      const sound = decoder.decodeFrames(packets.map(({ data }) => data));
      const frame = frameOf(library, sound.channelData, sound.sampleRate, decoded);

      decoded += sound.samplesDecoded;

      return sound.samplesDecoded === 0 ? [] : [frame];
    }),
  );
});

const uncompressed = (library: Library, track: InputAudioTrack) =>
  Stream.fromAsyncIterable(
    new AudioSampleSink(track).samples(),
    (cause) => new SoundError({ cause }),
  ).pipe(
    Stream.map((sample) => {
      const channels = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
        const channel = new Float32Array(sample.numberOfFrames);
        sample.copyTo(channel, { planeIndex, format: "f32-planar" });
        return channel;
      });
      const pts = Math.round(sample.timestamp * sample.sampleRate);

      sample.close();

      return [frameOf(library, channels, sample.sampleRate, pts)];
    }),
  );

const framesIn = Effect.fn("samples.frames")(function* (library: Library, track: InputAudioTrack) {
  const codec = yield* attempt(() => track.getCodec());

  switch (codec) {
    case "opus":
      return yield* compressed(library, track, "libopus");
    case "aac":
      return yield* compressed(library, track, "aac");
    case "mp3":
      return yield* mpeg(library, track);
    default:
      return codec?.startsWith("pcm-") === true || codec === "ulaw" || codec === "alaw"
        ? uncompressed(library, track)
        : yield* new SoundError({ cause: `Nothing here decodes ${codec}` });
  }
});

const resampler = Effect.fn("samples.resampler")(function* (library: Library, first: Frame) {
  const frame = yield* attempt(() => library.av_frame_alloc());
  const [, source, sink] = yield* attempt(() =>
    library.ff_init_filter_graph(
      `aresample=${sampleRate}:out_chlayout=mono:rematrix_maxval=1`,
      {
        sample_rate: first.sample_rate ?? sampleRate,
        sample_fmt: first.format,
        channel_layout: first.channel_layout ?? mono,
      },
      { sample_rate: sampleRate, sample_fmt: library.AV_SAMPLE_FMT_FLT, channel_layout: mono },
    ),
  );

  return (frames: ReadonlyArray<Frame>, fin: boolean) =>
    attempt(() => library.ff_filter_multi(source, sink, frame, [...frames], fin)).pipe(
      Effect.map((resampled) => resampled.map(({ data }): Float32Array => data)),
    );
});

export const samplesIn = Effect.fn("samples.in")(function* (recording: Recording) {
  const sound = yield* openSound(recording);

  if (sound === null) {
    return null;
  }

  const library = yield* libav;
  const [first, frames] = yield* (yield* framesIn(library, sound.track)).pipe(
    Stream.flatMap(Stream.fromIterable),
    Stream.peel(Sink.head()),
  );

  if (Option.isNone(first)) {
    return yield* new SoundError({ cause: "None of it could be decoded" });
  }

  const resample = yield* resampler(library, first.value);
  const parts = [
    ...(yield* resample([first.value], false)),
    ...(yield* frames.pipe(
      Stream.grouped(framesAtOnce),
      Stream.mapEffect((some) => resample(some, false)),
      Stream.runCollect,
    )).flat(),
    ...(yield* resample([], true)),
  ];
  const samples = new Float32Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;

  for (const part of parts) {
    samples.set(part, at);
    at += part.length;
  }

  return samples;
}, Effect.scoped);
