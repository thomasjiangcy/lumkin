import { Effect, Layer, Option } from "effect";

import { Cloudflare } from "#connections/cloudflare.ts";
import { Control } from "#control/control.ts";
import { sharedSetting } from "#control/settings.ts";
import { NotTranscribed, Transcription } from "./transcription.ts";

export const layer = Layer.effect(
  Transcription,
  Effect.gen(function* () {
    const cloudflare = yield* Cloudflare;
    const control = yield* Control;

    return {
      transcribe: Effect.fn("transcription.transcribe")(function* (audio) {
        const provider = yield* sharedSetting("transcription.provider").pipe(
          Effect.provideService(Control, control),
          Effect.orDie,
        );

        if (Option.isNone(provider)) {
          return yield* new NotTranscribed({ why: "not-connected" });
        }
        switch (provider.value) {
          case "cloudflare_workers_ai":
            return yield* cloudflare.transcribe(audio);
        }
      }),
    };
  }),
);
