import { Effect, Option } from "effect";

import { Cloudflare } from "#connections/cloudflare.ts";
import type { Transcriber } from "#transcription/transcribers.ts";

export const cloudflareTranscriber = Effect.map(
  Cloudflare,
  ({ account, transcribe, forget }): Transcriber => ({
    name: "cloudflare_workers_ai",
    place: "through Cloudflare",
    transcribe,
    hasKey: Effect.map(Effect.orDie(account), Option.isSome),
    forget: Effect.orDie(forget),
  }),
);
