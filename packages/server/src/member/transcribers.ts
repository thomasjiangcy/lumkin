import type { Effect } from "effect";

import { cloudflareTranscriber } from "#cloudflare/transcriber.ts";
import { localTranscriber } from "#transcription/local/transcriber.ts";
import { Transcribers } from "#transcription/transcribers.ts";

export const MemberTranscribers = Transcribers.layerFrom<
  Effect.Services<typeof localTranscriber | typeof cloudflareTranscriber>
>(localTranscriber, cloudflareTranscriber);
