import { Context, Effect, Layer, Option } from "effect";

import type { TranscriptionProvider } from "@lumkin/api/providers.ts";
import { Control } from "#control/control.ts";
import { sharedSetting } from "#control/settings.ts";
import { TranscriptionProblem } from "./problem.ts";
import { NotTranscribed, type Transcribe, Transcription } from "./transcription.ts";

export interface Transcriber {
  readonly name: typeof TranscriptionProvider.Type;
  readonly place: string;
  readonly transcribe: Transcribe;
  readonly hasKey: Effect.Effect<boolean>;
  readonly forget: Effect.Effect<void>;
}

export class Transcribers extends Context.Service<Transcribers, ReadonlyArray<Transcriber>>()(
  "lumkin/Transcribers",
) {
  static readonly layerFrom = <R>(
    ...transcribers: ReadonlyArray<Effect.Effect<Transcriber, never, R>>
  ) => Layer.effect(Transcribers, Effect.all(transcribers));
}

export const ChosenTranscriber = Layer.effect(
  Transcription,
  Effect.gen(function* () {
    const transcribers = yield* Transcribers;
    const control = yield* Control;
    const { became } = yield* TranscriptionProblem;
    const learn = ({ why }: NotTranscribed) =>
      why === "refused" || why === "account"
        ? became(why)
        : why === "used-up" || why === "unusable"
          ? became(null)
          : Effect.void;

    return {
      transcribe: Effect.fn("transcription.transcribe")(function* (recording, part) {
        const provider = yield* sharedSetting("transcription.provider").pipe(
          Effect.provideService(Control, control),
          Effect.orDie,
        );
        const chosen = transcribers.find(({ name }) => name === Option.getOrNull(provider));

        if (chosen === undefined) {
          return yield* new NotTranscribed({ why: "not-connected" });
        }

        return yield* chosen.transcribe(recording, part).pipe(
          Effect.tap(() => became(null)),
          Effect.tapError(learn),
        );
      }),
    };
  }),
);
