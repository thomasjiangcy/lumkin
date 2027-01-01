import { Schema } from "effect";

import { jsonLines } from "#prompt/json-lines.ts";
import { isDay } from "./day.ts";
import type { SourcedNote } from "./found.ts";
import { shortId } from "./short-id.ts";
import { forModel, howToWrite, problemInText } from "./written.ts";

const Tidied = Schema.Struct({
  replaces: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      why: Schema.Literals(["joined", "changed", "wrong"]),
      shown_by: Schema.NullOr(Schema.String),
    }),
  ),
  text: Schema.String,
  matters_when: Schema.String,
  true_from: Schema.NullOr(Schema.String),
  true_until: Schema.NullOr(Schema.String),
});
export type Tidied = typeof Tidied.Type;

const Ended = Schema.Struct({ id: Schema.String, on: Schema.String });

export const AllTidied = Schema.Struct({
  notes: Schema.Array(Tidied),
  ended: Schema.Array(Ended),
});
export type AllTidied = typeof AllTidied.Type;

export const tidyingInstructions = `You look after the notes that Lumkin, a personal assistant, keeps about the people who talk to it. Lumkin reads them in later chats. You get today's date and some of the notes. Find the ones that need tidying, and leave the others out of your answer.

Each note has who said it in "said_by" and when in "said_on". "known_to" has the groups that know it, or "private" if none does.

In "notes", write one new note to take over from:
- notes that say the same thing, even if one says more
- notes that can't all be true now. Go by what was said last.

Each note is one statement about one thing. Being about the same person or subject isn't enough: notes that each say something different stay apart. Keep every detail that's still true, and say no more than the notes do. If people disagree, say who thinks what.

For each new note, fill in:
- "replaces": the notes it takes over from, each with its "id" and:
  - "why": "joined" if it's still true and the new note says all of it. "changed" if it used to be true. "wrong" if it never was.
  - "shown_by": for "changed" and "wrong", the id of the other note that shows it. null for "joined".
${howToWrite}

Only notes with the same "known_to" can be "joined".

In "ended", put notes without "true_until" where everything the note says was over before today, each with its "id" and the last day it was true in "on". A note isn't over just because it's old, or because nobody has mentioned it since.`;

export const tidyingMessage = (owner: string, today: string, notes: ReadonlyArray<SourcedNote>) =>
  `Today is ${today}.

# Notes

${jsonLines(notes.map(forModel(owner)))}`;

export type Kept = SourcedNote & {
  readonly group: string | null;
  readonly events: ReadonlyArray<string>;
  readonly byOwner: boolean;
  readonly mattersWhen: string;
};

export const checkEnded = (
  { id, on }: typeof Ended.Type,
  notes: ReadonlyArray<Kept>,
  today: string,
) => {
  const note = notes.find((one) => shortId(one.id) === id);

  return note === undefined ||
    note.until !== null ||
    !isDay(on) ||
    on >= today ||
    (note.from !== null && note.from > on)
    ? undefined
    : note;
};

export const checkTidied = (tidied: Tidied, notes: ReadonlyArray<Kept>) => {
  const find = (id: string | null) => notes.find((note) => shortId(note.id) === id);
  const replaces = tidied.replaces.flatMap(({ id, why, shown_by: shownBy }) => {
    const old = find(id);
    const other = find(shownBy);

    return old === undefined || (why !== "joined" && (other === undefined || other === old))
      ? []
      : [{ old, why, other: why === "joined" ? undefined : other }];
  });
  const all = new Set(replaces.flatMap(({ old, other }) => (other ? [old, other] : [old])));
  const groups = new Set([...all].map(({ group }) => group));
  const group = groups.size === 1 ? ([...groups][0] ?? null) : null;
  const joined = replaces.filter(({ why }) => why === "joined");
  if (
    replaces.length === 0 ||
    replaces.length < tidied.replaces.length ||
    new Set(replaces.map(({ old }) => old)).size < replaces.length ||
    joined.some(({ old }) => old.group !== group) ||
    replaces.some(({ old, other }) => old.byOwner && other?.byOwner === false) ||
    all.size === 1 ||
    problemInText(tidied) !== undefined
  ) {
    return undefined;
  }

  return {
    group,
    events: [...new Set([...all].flatMap(({ events }) => events))],
    replaces: replaces.map(({ old, why }) => ({ id: old.id, why })),
  };
};
