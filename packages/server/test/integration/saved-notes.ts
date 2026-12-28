import { randomUUID } from "node:crypto";

import { Effect } from "effect";

import { type NewNote, saveNote } from "#notes/notes.ts";
import { logged } from "./logged.ts";
import { owner } from "./new-database.ts";

const says = (threadId: string, text: string, by: object) =>
  logged(threadId, "input", {
    queueId: randomUUID(),
    receivedAt: 0,
    content: [{ type: "text", text }],
    ...by,
  });

export const save = Effect.fnUntraced(function* (
  threadId: string,
  text: string,
  { by = { authorId: owner }, ...more }: Partial<NewNote> & { readonly by?: object } = {},
) {
  return yield* saveNote(threadId, {
    text,
    mattersWhen: "planning.",
    messages: [yield* says(threadId, text, by)],
    ...more,
  });
});
