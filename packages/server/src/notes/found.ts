import { Schema } from "effect";

import { Id } from "@lumkin/api/ids.ts";
import { shortId } from "./short-id.ts";

export const Found = Schema.Struct({
  id: Id,
  text: Schema.String,
  from: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.String),
  ended: Schema.Boolean,
});
export type Found = typeof Found.Type;

const AddedNote = Schema.Struct({
  ...Found.fields,
  replaces: Schema.optionalKey(Schema.Array(Id)),
});

export const PinnedNotes = Schema.Struct({ notes: Schema.Array(Found) });
export type PinnedNotes = typeof PinnedNotes.Type;

export const NotesFound = Schema.Struct({
  messageId: Id,
  added: Schema.Array(AddedNote),
  search: Schema.Struct({
    by: Schema.Literals(["meaning", "words"]),
    milliseconds: Schema.Int,
    closest: Schema.Array(Schema.Struct({ id: Id, score: Schema.optionalKey(Schema.Number) })),
  }),
});
export type NotesFound = typeof NotesFound.Type;

export const shown = ({ id, text, from, until, ended, replaces = [] }: typeof AddedNote.Type) => {
  const when = ended ? `until ${until}` : from === null ? "" : `from ${from}`;
  const instead = replaces.map((old) => `[${shortId(old)}]`).join(", ");

  return `- ${when === "" ? "" : `(${when}) `}${text} [${shortId(id)}]${instead === "" ? "" : `, instead of ${instead}`}`;
};
