import { Data, Effect } from "effect";
import {
  ALL_FORMATS,
  BufferTarget,
  Conversion,
  CustomSource,
  Input,
  MkvOutputFormat,
  Output,
} from "mediabunny";

import type { Recording } from "./transcription.ts";

const packetsToWeigh = 200;

export class SoundError extends Data.TaggedError("SoundError")<{ readonly cause: unknown }> {}

export const attempt = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new SoundError({ cause }) });

export const openSound = Effect.fn("sound.open")(function* ({ size, read }: Recording) {
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const input = yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new Input({
          formats: ALL_FORMATS,
          source: new CustomSource({
            getSize: () => size,
            read: (start, end) => run(read(start, end - start)),
            prefetchProfile: "fileSystem",
            handleUnhandledError: () => undefined,
          }),
        }),
    ),
    (input) => Effect.sync(() => input.dispose()),
  );
  const track = yield* attempt(() => input.getPrimaryAudioTrack());

  return track === null ? null : { input, track };
});

export const soundIn = Effect.fn("sound.parts")(function* (recording: Recording) {
  const sound = yield* openSound(recording);

  if (sound === null) {
    return null;
  }

  const { input, track } = sound;

  const between = Effect.fn("sound.between")(function* (start: number, end: number) {
    const target = new BufferTarget();
    const conversion = yield* attempt(() =>
      Conversion.init({
        input,
        output: new Output({ format: new MkvOutputFormat(), target }),
        video: { discard: true },
        audio: (each) => (each === track ? {} : { discard: true }),
        trim: { start, end },
        copy: { mode: "forced" },
        showWarnings: false,
      }),
    );

    yield* attempt(() => conversion.execute());

    return target.buffer === null
      ? yield* new SoundError({ cause: "Nothing was written" })
      : new Uint8Array(target.buffer);
  });

  return {
    seconds: yield* attempt(() => input.computeDuration([track])),
    bytesPerSecond:
      (yield* attempt(() => track.computePacketStats(packetsToWeigh))).averageBitrate / 8,
    between,
  };
});
