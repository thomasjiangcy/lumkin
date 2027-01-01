import { Schema } from "effect";

import { jsonLines } from "#prompt/json-lines.ts";
import type { SourcedNote } from "./found.ts";
import { longestNote, mattersWhen } from "./rules.ts";
import { shortId } from "./short-id.ts";
import type { Kept } from "./tidied.ts";
import { forModel, problemInText } from "./written.ts";

const mostCombined = 3;

const Combined = Schema.Struct({
  from: Schema.Array(Schema.String),
  text: Schema.String,
  matters_when: Schema.String,
  true_from: Schema.NullOr(Schema.String),
  true_until: Schema.NullOr(Schema.String),
});
export type Combined = typeof Combined.Type;

export const AllCombined = Schema.Struct({ notes: Schema.Array(Combined) });

export const combiningInstructions = `You look after the notes that Lumkin, a personal assistant, keeps about the people who talk to it. Lumkin reads them in later chats, and usually sees only a few at a time. You get today's date and the notes it has now.

Each note has who said it in "said_by" and when in "said_on". "known_to" has the groups that know it, or "private" if none does. "new" is true for notes you haven't seen before.

Each was written from one chat, so none can say what only shows across several. Write that down: a note where notes from different days show what a person is like or what their life is like right now, and none of the notes says it. For example, what they enjoy or care about, how they decide things or like to be helped, what they're working towards, or what's taking up their time and thoughts.

Describe the person. Leave out advice, and what follows from putting dates, times, costs or tasks side by side. Lumkin works that out when it comes up. Say only what the notes show, without guessing at feelings or reasons. Leave out what a note already says, even in other words.

Write only what the new notes help show, together with others, and at most ${mostCombined} notes: the ones that say most about them. A note is worth writing only if knowing it would change how Lumkin talks to them or helps them. If there's none, write none.

For each note, fill in:
- "from": the ids of the notes that show it, at least two, with at least one new note.
- "text": One statement about one thing, that makes sense on its own. Start with whose fact it is. Use names, and real dates instead of words like tomorrow. At most ${longestNote} characters.
- "true_from" and "true_until": days like 2027-02-01, only when the notes give a date. Anything that will be over on a known day needs "true_until".
- "matters_when": ${mattersWhen}`;

export const combiningMessage = (
  owner: string,
  today: string,
  notes: ReadonlyArray<SourcedNote>,
  unread: ReadonlySet<string>,
) =>
  `Today is ${today}.

# Notes

${jsonLines(notes.map((note) => ({ ...forModel(owner)(note), new: unread.has(note.id) })))}`;

export const checkCombined = (
  combined: ReadonlyArray<Combined>,
  notes: ReadonlyArray<Kept>,
  unread: ReadonlySet<string>,
) =>
  combined
    .flatMap((one) => {
      const ids = new Set(one.from);
      const from = notes.filter(({ id }) => ids.has(shortId(id)));
      const [group, ...others] = new Set(from.map((note) => note.group));

      return from.length < Math.max(2, ids.size) ||
        !from.some(({ id }) => unread.has(id)) ||
        problemInText(one) !== undefined
        ? []
        : [
            {
              note: {
                text: one.text,
                mattersWhen: one.matters_when,
                from: one.true_from ?? undefined,
                until: one.true_until ?? undefined,
              },
              group: others.length === 0 ? (group ?? null) : null,
              events: [...new Set(from.flatMap(({ events }) => events))],
            },
          ];
    })
    .slice(0, mostCombined);
