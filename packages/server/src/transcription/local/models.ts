import { mkdir, statfs } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";

import { Context, Effect, Layer } from "effect";

import { type Downloader, downloader, type Wanted } from "#downloads.ts";
import { runtime } from "#unpacked.ts";
import type { Models } from "./program.ts";

type Published = { readonly detector: Wanted; readonly transcriber: Wanted };

export const published: Published = {
  detector: {
    url: "https://huggingface.co/handy-computer/silero-vad-v6.2-gguf/resolve/97bbd75179f535e4708bccdf61e9278b8b60dfc7/silero-vad-v6.2-F32.gguf",
    name: "silero-vad-v6.2-F32.gguf",
    checksum: "0d871a800c420fdd5d1b17a3aea4296d1c39608f0ff4a9295eb76457eb1c88e6",
    size: 1_241_056,
  },
  transcriber: {
    url: "https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/e964315c3683c5c767418452ccce0819f455ac11/cohere-transcribe-2.0-nano-Q4_K_M.gguf",
    name: "cohere-transcribe-2.0-nano-Q4_K_M.gguf",
    checksum: "96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81",
    size: 334_728_224,
  },
};

const leastMemory = 1.8 * 1000 ** 3;
const spareDisk = 500 * 1000 ** 2;

export class TranscriptionModels extends Context.Service<
  TranscriptionModels,
  Downloader & {
    readonly fits: Effect.Effect<boolean>;
    readonly paths: Models;
  }
>()("lumkin/transcription/TranscriptionModels") {
  static readonly layerFrom = ({ detector, transcriber }: Published) =>
    Layer.effect(
      TranscriptionModels,
      Effect.gen(function* () {
        const directory = join(yield* runtime, "transcription-models");
        const version = `${transcriber.checksum.slice(0, 12)}-${detector.checksum.slice(0, 12)}`;
        const download = yield* downloader(
          "speech model",
          version,
          [detector, transcriber],
          directory,
        );

        return {
          ...download,
          fits: Effect.promise(async () => {
            await mkdir(directory, { recursive: true });
            const { bavail, bsize } = await statfs(directory);

            return (
              totalmem() >= leastMemory &&
              bavail * bsize >= detector.size + transcriber.size + spareDisk
            );
          }),
          paths: {
            detector: join(download.folder, detector.name),
            transcriber: join(download.folder, transcriber.name),
          },
        };
      }),
    );

  static readonly layer = TranscriptionModels.layerFrom(published);
}
