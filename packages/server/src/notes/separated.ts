import { Schema } from "effect";

import { chatLines, jsonLines } from "#prompt/json-lines.ts";
import type { Line } from "#thread/chat.ts";
import type { SourcedNote } from "./found.ts";
import { alwaysMatters } from "./rules.ts";
import { shortId } from "./short-id.ts";
import { forModel, howToWrite, problemInText } from "./written.ts";

const Statement = Schema.Struct({
  from: Schema.Array(Schema.Int),
  text: Schema.String,
  matters_when: Schema.String,
  true_from: Schema.NullOr(Schema.String),
  true_until: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
});

const Separated = Schema.Struct({ id: Schema.String, statements: Schema.Array(Statement) });
export type Separated = typeof Separated.Type;

export const AllSeparated = Schema.Struct({ notes: Schema.Array(Separated) });

export const separatingInstructions = `You look after the notes that Lumkin, a personal assistant, keeps about the people who talk to it. Each note should be one statement about one thing, so that someone could be told it without learning anything else. Some older ones hold several. You get some of the notes, and the messages they were written from.

Find the notes that hold several statements, and write each of them again as single statements, going by the messages. Who Mei is married to, how old her son is and where she works are three statements. What changes the meaning of a statement stays with it, like an exception, a condition or a reason. If the note says that someone mustn't know something, every statement that could give it away says so too. Otherwise say nothing about who may know. Leave out notes that are one statement already.

Together, the new statements say everything the old note does and nothing it doesn't, because some people may know the note but not the messages. Use the messages to understand the note and to see which of them each statement comes from. Never add a detail that only they have, however small. Where the note is more recent or more careful than a message, go by the note. Some notes come without messages, so go by the note alone.

For each note you write again, give its "id" and its "statements". For each statement, fill in:
${howToWrite}
- "from": the ids of the messages that say it, out of the note's own "messages". Empty if the note has none.
- "pinned": true only if the old note is pinned and this statement is something Lumkin must never miss: ${alwaysMatters}, or something they said to always remember.`;

export type WithMessages = SourcedNote & {
  readonly pinned: boolean;
  readonly messages: ReadonlyArray<Line>;
};

export const separatingMessage = (
  owner: string,
  zone: string,
  notes: ReadonlyArray<WithMessages>,
) => {
  const messages = new Map(notes.flatMap((note) => note.messages.map((line) => [line.id, line])));

  return `# Notes

${jsonLines(
  notes.map(({ pinned, messages: from, groups: _groups, ...note }) => ({
    ...forModel(owner)(note),
    pinned,
    messages: from.map(({ id }) => id),
  })),
)}

# Messages

${chatLines(
  [...messages.values()].toSorted((one, other) => one.id - other.id),
  zone,
)}`;
};

export const checkSeparated = <const One extends WithMessages>(
  { id, statements }: Separated,
  notes: ReadonlyArray<One>,
) => {
  const note = notes.find((one) => shortId(one.id) === id);
  const own = new Set(note?.messages.map((line) => line.id));
  const isRight = (statement: typeof Statement.Type) =>
    statement.from.length > 0 === own.size > 0 &&
    statement.from.every((message) => own.has(message)) &&
    problemInText(statement) === undefined;

  return note !== undefined && statements.length > 1 && statements.every(isRight)
    ? { note, statements }
    : undefined;
};
