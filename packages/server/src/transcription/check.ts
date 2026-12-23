import { Effect } from "effect";

import { Transcription } from "./transcription.ts";

const rate = 8000;

const makeSilence = () => {
  const samples = Buffer.alloc(rate);
  const head = Buffer.alloc(44);

  head.write("RIFF", 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(samples.length, 40);

  return new Uint8Array(Buffer.concat([head, samples]));
};

const silence = makeSilence();

export const checkTranscription = Effect.fn("transcription.check")(function* () {
  const { transcribe } = yield* Transcription;

  return yield* transcribe({
    size: silence.length,
    read: (offset, bytesToRead) => Effect.succeed(silence.subarray(offset, offset + bytesToRead)),
  }).pipe(
    Effect.as({ works: true }),
    Effect.catchIf(
      ({ why }) => why !== "unavailable",
      ({ why }) => Effect.succeed({ works: why === "used-up" || why === "unusable" }),
    ),
  );
});
