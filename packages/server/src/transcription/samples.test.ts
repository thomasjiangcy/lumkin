import { readFile } from "node:fs/promises";

import { assert, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { filmOf } from "../../test/integration/counted-recording.ts";
import { sampleRate, samplesIn } from "./samples.ts";

const tone = (name: string) =>
  Effect.promise(() => readFile(new URL(`./tones/${name}`, import.meta.url)));

const decoded = (bytes: Uint8Array) =>
  samplesIn({
    size: bytes.length,
    read: (offset, bytesToRead) => Effect.succeed(bytes.subarray(offset, offset + bytesToRead)),
  });

const wave = (rate: number, channels: number, hertz: number) => {
  const frames = Array.from({ length: rate }, (_, at) =>
    Math.round(16_384 * Math.sin((2 * Math.PI * hertz * at) / rate)),
  );
  const samples = Buffer.from(
    Int16Array.from(frames.flatMap((sample) => Array.from({ length: channels }, () => sample)))
      .buffer,
  );
  const head = Buffer.alloc(44);

  head.write("RIFF", 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(samples.length, 40);

  return new Uint8Array(Buffer.concat([head, samples]));
};

const silentMpeg = (frames: number) => {
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0xc0]);

  return new Uint8Array(Buffer.concat(Array.from({ length: frames }, () => frame)));
};

const middleOf = (samples: Float32Array) =>
  samples.subarray(samples.length * 0.25, samples.length * 0.75);

const loudness = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);

const hertzOf = (samples: Float32Array) => {
  const rises = samples.reduce(
    (count, sample, at) => count + Number(sample >= 0 && (samples[at - 1] ?? 0) < 0),
    0,
  );

  return (rises * sampleRate) / samples.length;
};

it.live.each([
  { kind: "Opus", bytes: tone("tone.ogg") },
  { kind: "AAC", bytes: tone("tone.m4a") },
  { kind: "uncompressed", bytes: Effect.sync(() => wave(44_100, 2, 440)) },
  { kind: "surround", bytes: Effect.sync(() => wave(48_000, 6, 440)) },
])("hears a tone in $kind sound", ({ bytes }) =>
  Effect.gen(function* () {
    const samples = yield* decoded(yield* bytes);

    assert(samples !== null);
    expect(samples.length / sampleRate).toBeGreaterThan(0.95);
    expect(samples.length / sampleRate).toBeLessThan(1.1);
    expect(Math.abs(hertzOf(middleOf(samples)) - 440)).toBeLessThan(10);
    expect(loudness(middleOf(samples))).toBeCloseTo(0.5 / Math.SQRT2, 2);
  }),
);

it.live("decodes MP3", () =>
  Effect.gen(function* () {
    const samples = yield* decoded(silentMpeg(100));

    assert(samples !== null);
    expect(samples.length / sampleRate).toBeCloseTo((100 * 1152) / 44_100, 1);
    expect(loudness(samples)).toBeLessThan(0.001);
  }),
);

it.live("leaves out what's too high to keep, rather than turning it into another sound", () =>
  Effect.gen(function* () {
    const samples = yield* decoded(wave(48_000, 1, 11_000));

    assert(samples !== null);
    expect(loudness(middleOf(samples))).toBeLessThan(0.01);
  }),
);

it.live("hears the rest of a recording that's damaged partway", () =>
  Effect.gen(function* () {
    const bytes = new Uint8Array(yield* tone("tone.m4a"));
    const middle = Math.floor(bytes.length / 2);
    const samples = yield* decoded(bytes.fill(0xa5, middle, middle + 300));

    assert(samples !== null);
    expect(samples.length / sampleRate).toBeGreaterThan(0.8);
    expect(Math.abs(hertzOf(samples.subarray(1600, 4800)) - 440)).toBeLessThan(10);
  }),
);

it.live("says when there's no sound, or none it can decode", () =>
  Effect.gen(function* () {
    expect(yield* decoded(yield* Effect.promise(() => filmOf(null)))).toBeNull();
    expect(yield* Effect.flip(decoded(new Uint8Array(2000).fill(7)))).toMatchObject({
      _tag: "SoundError",
    });
  }),
);
