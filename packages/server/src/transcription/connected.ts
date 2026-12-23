import { Effect, Layer, Option } from "effect";

import { Cloudflare } from "#connections/cloudflare.ts";
import { Control } from "#control/control.ts";
import { sharedSetting } from "#control/settings.ts";
import { TranscriptionProblem } from "./problem.ts";
import { LocalTranscription } from "./local/transcription.ts";
import { NotTranscribed, Transcription } from "./transcription.ts";

export const layer = Layer.effect(
  Transcription,
  Effect.gen(function* () {
    const cloudflare = yield* Cloudflare;
    const local = yield* LocalTranscription;
    const control = yield* Control;
    const { became } = yield* TranscriptionProblem;
    const learn = ({ why }: NotTranscribed) =>
      why === "refused" || why === "account"
        ? became(why)
        : why === "used-up" || why === "unusable"
          ? became(null)
          : Effect.void;

    return {
      transcribe: Effect.fn("transcription.transcribe")(function* (recording) {
        const provider = yield* sharedSetting("transcription.provider").pipe(
          Effect.provideService(Control, control),
          Effect.orDie,
        );

        if (Option.isNone(provider)) {
          return yield* new NotTranscribed({ why: "not-connected" });
        }
        switch (provider.value) {
          case "local":
            return yield* local.transcribe(recording);
          case "cloudflare_workers_ai":
            return yield* cloudflare.transcribe(recording).pipe(
              Effect.tap(() => became(null)),
              Effect.tapError(learn),
            );
        }
      }),
    };
  }),
);
