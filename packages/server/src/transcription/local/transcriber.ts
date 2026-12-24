import { Effect } from "effect";

import { Member } from "#member/member.ts";
import type { Transcriber } from "../transcribers.ts";
import { TranscriptionModels } from "./models.ts";
import { LocalTranscription } from "./transcription.ts";

export const localTranscriber = Effect.gen(function* () {
  const { transcribe } = yield* LocalTranscription;
  const { cancel } = yield* TranscriptionModels;
  const { id } = yield* Member;

  return {
    name: "local",
    place: "on this server",
    transcribe,
    hasKey: Effect.succeed(false),
    forget: cancel(id),
  } satisfies Transcriber;
});
