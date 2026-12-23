import { Context, Data, Effect } from "effect";

import type { NoTranscript } from "@lumkin/api/content.ts";

export class NotTranscribed extends Data.TaggedError("NotTranscribed")<{
  readonly why: typeof NoTranscript.Type;
  readonly until?: number;
}> {}

export type Transcribe = (audio: Uint8Array) => Effect.Effect<string, NotTranscribed>;

export const Transcription = Context.Reference<{ readonly transcribe: Transcribe }>(
  "lumkin/Transcription",
  {
    defaultValue: () => ({
      transcribe: () => Effect.fail(new NotTranscribed({ why: "not-connected" })),
    }),
  },
);
