import { workInQuietThreads } from "./quiet.ts";
import { skipStretch, writeNotes } from "./writer.ts";

export const notesWork = {
  name: "notes",
  does: "write notes",
  work: writeNotes,
  giveUp: skipStretch,
} as const;

export const WriteNotes = workInQuietThreads(notesWork);
