import { Context, Data, Effect } from "effect";

import type { NoTranscript } from "@lumkin/api/content.ts";
import type { FileError } from "#files/store.ts";

export class NotTranscribed extends Data.TaggedError("NotTranscribed")<{
  readonly why: typeof NoTranscript.Type;
  readonly until?: number;
}> {}

export type Recording = {
  readonly size: number;
  readonly read: (offset: number, bytesToRead: number) => Effect.Effect<Uint8Array, FileError>;
};

export type Part = { readonly start: number; readonly end: number };

export type Transcribe = (
  recording: Recording,
  part?: Part,
) => Effect.Effect<string, NotTranscribed>;

export const Transcription = Context.Reference<{ readonly transcribe: Transcribe }>(
  "lumkin/Transcription",
  {
    defaultValue: () => ({
      transcribe: () => Effect.fail(new NotTranscribed({ why: "not-connected" })),
    }),
  },
);
