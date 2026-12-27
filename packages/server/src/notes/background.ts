import { workInQuietThreads } from "#thread/quiet.ts";
import { skipStretch, writeNotes } from "./writer.ts";

export const notesWork = {
  name: "notes",
  does: "write notes",
  progress: "noted_threads",
  onlyGroups: false,
  work: writeNotes,
  giveUp: skipStretch,
} as const;

export const WriteNotes = workInQuietThreads(notesWork);
