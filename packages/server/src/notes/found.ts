import { Schema } from "effect";

import { Id } from "@lumkin/api/ids.ts";
import { shortId } from "./short-id.ts";

export const Note = Schema.Struct({
  id: Id,
  text: Schema.String,
  from: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.String),
  ended: Schema.Boolean,
});
export type Note = typeof Note.Type;

const Sourced = Schema.Struct({
  saidBy: Schema.Array(Schema.NullOr(Schema.String)),
  saidOn: Schema.String,
  groups: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
});
export type Sourced = typeof Sourced.Type;

const SourcedNote = Schema.Struct({ ...Note.fields, ...Sourced.fields });
export type SourcedNote = typeof SourcedNote.Type;

const AddedNote = Schema.Struct({
  ...SourcedNote.fields,
  replaces: Schema.optionalKey(Schema.Array(Id)),
});

export const PinnedNotes = Schema.Struct({ notes: Schema.Array(SourcedNote) });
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

const knownTo = (groups: ReadonlyArray<string | null>) =>
  groups.length === 0
    ? "private"
    : groups
        .map((name) => (name === null ? "a group" : `group ${JSON.stringify(name)}`))
        .join(", ");

export const sourceOf = ({ saidBy, saidOn, groups }: Sourced) =>
  [
    ...saidBy.map((name) => (name === null ? "the owner" : JSON.stringify(name))),
    saidOn,
    ...(groups === undefined ? [] : [knownTo(groups)]),
  ].join(", ");

export const shown = (note: typeof AddedNote.Type) => {
  const { id, text, from, until, ended, replaces = [] } = note;
  const when = ended ? `(until ${until}) ` : from === null ? "" : `(from ${from}) `;
  const instead = replaces.map((old) => `[${shortId(old)}]`).join(", ");

  return `- ${when}${text} [${shortId(id)}] (${sourceOf(note)})${instead === "" ? "" : `, instead of ${instead}`}`;
};
