import { Schema } from "effect";

import { Answer, OfferMade, type StoredOffer } from "#offers/made.ts";
import { aboutOffers } from "#offers/offer.ts";
import { chatLines, jsonLines, minute } from "#prompt/json-lines.ts";
import { isPerson, type nextStretch } from "#thread/chat.ts";
import { isDay } from "./day.ts";
import type { SourcedNote } from "./found.ts";
import { alwaysMatters, longestNote, mattersWhen, neverNoted, onItsOwn } from "./rules.ts";
import { shortId } from "./short-id.ts";

const mostNotes = 20;

const Draft = Schema.Struct({
  how: Schema.Literals(["new", "same", "changed", "corrected"]),
  replaces: Schema.Array(Schema.String),
  from: Schema.Array(Schema.Int),
  text: Schema.NullOr(Schema.String),
  matters_when: Schema.NullOr(Schema.String),
  true_from: Schema.NullOr(Schema.String),
  true_until: Schema.NullOr(Schema.String),
  pinned: Schema.NullOr(Schema.Boolean),
});
export type Draft = typeof Draft.Type;

export const Written = Schema.Struct({
  notes: Schema.Array(Draft),
  skipped: Schema.Array(Schema.Struct({ messages: Schema.Array(Schema.Int), why: Schema.String })),
  offers: Schema.Array(Schema.Struct({ ...OfferMade.fields, answer: Schema.NullOr(Answer) })),
  answered: Schema.Array(Schema.Struct({ id: Schema.String, answer: Answer })),
});
export type Written = typeof Written.Type;

export const howToWrite = `- "text": ${onItsOwn} At most ${longestNote} characters.
- "true_from" and "true_until": days like 2027-02-01, only when they give a date. Anything that will be over on a known day needs "true_until".
- "matters_when": ${mattersWhen}`;

export const writersInstructions = `You keep notes about the people who talk to Lumkin, a personal assistant. Lumkin reads them in later chats, where it can't see this one. You get the new messages from one chat, a few earlier ones so you can follow them, and older notes that might be related. Write notes only about what people say in the new messages.

Each older note has who said it in "said_by" and when in "said_on". In a private chat, "known_to" has the groups that know it, or "private" if none does.

Write a note when knowing it later would help Lumkin understand them or help them better: facts about the people and their lives, their plans, what's still on their mind when the chat ends, like something they're considering, looking into, worried about or trying to fix, and how they want Lumkin to work. It doesn't have to last to be worth noting. If they're only considering something, say so.

Don't note:
- jokes or guesses
- requests and remarks that are over once the chat is, unless they show something about the people that will still matter
- what only Lumkin, a web page or a forwarded message says, unless a person relies on it
- what Lumkin already keeps somewhere else. "tools_used" on its messages lists the tools it used. What it created or changed that way is kept. If "tools_used" is empty, nothing was, whatever Lumkin said. Still note anything else that came up along the way.
- ${neverNoted}

Each note is one statement about one thing, so that someone could be told it without learning anything else. Who Mei is married to, how old her son is and where she works are three notes, even when she says them in one message. What changes the meaning of a statement stays with it, like an exception, a condition, a reason or who mustn't know. If people disagree, say who thinks what.

When people correct how Lumkin works, the task it came up in is usually only an example. Write what they want from now on in any task, unless they limit it to one kind.

For each note, fill in:
${howToWrite}
- "from": the ids of the messages people sent that say it.
- "how", compared with the older notes:
  - "new": none of them says it. When people add something to what an older note says, write only what they added.
  - "same": an older note already says it. Leave "text" and the rest null.
  - "changed": an older note used to be true. Write how things are now, keeping what's still true. If something is done with or they've dropped it, say so.
  - "corrected": an older note was never right. Write the right version.
- "replaces": the ids of the older notes it repeats or takes over from.
- "pinned": true only for what Lumkin must never miss about the people who talk to it, their partner and their children: ${alwaysMatters}, or when they say to always remember it.

Put every new message a person sent in some note's "from" or in "skipped", with a few words on why.

Separately, list in "offers" what Lumkin offered in the new messages, without being asked, to start doing for them, if it's one of these. It keeps Lumkin from offering the same thing twice. Usually there are none.

${jsonLines(Object.entries(aboutOffers).map(([offer, { youCould }]) => ({ offer, lumkin_could: youCould })))}

- "offer": which one it was.
- "about": what it would take care of, in a few words, like "the list of school dates".
- "answer": "yes" if someone took it up in the new messages, "no" if they turned it down. Otherwise null: they didn't answer, put it off, like "not now" or "maybe later", or only said "ok" and went on to something else.

If there are "Offers still open", they were made earlier and nobody has answered yet. In "answered", list the ones people said yes or no to in the new messages, with their "id" and "answer". Leave out the rest, even if people wrote about the same thing without answering the offer.`;

type Older = SourcedNote & { readonly pinned: boolean };

type Stretch = NonNullable<ReturnType<typeof nextStretch>>;

export const forModel =
  (owner: string) =>
  ({ id, text, from, until, saidBy, saidOn, groups }: SourcedNote) => ({
    id: shortId(id),
    text,
    true_from: from,
    true_until: until,
    said_by: saidBy.map((name) => name ?? owner),
    said_on: saidOn,
    known_to: groups?.length === 0 ? "private" : groups?.map((name) => name ?? "a group"),
  });

const openOffers = (open: ReadonlyArray<StoredOffer>, zone: string) =>
  open.length === 0
    ? ""
    : `
# Offers still open

${jsonLines(
  open.map(({ id, about, offer, createdAt }) => ({
    id: shortId(id),
    lumkin_could: aboutOffers[offer].youCould,
    about,
    offered: minute(createdAt, zone),
  })),
)}
`;

export const writersMessage = ({
  chat,
  owner,
  zone,
  older,
  open,
  before,
  messages,
}: Pick<Stretch, "before" | "messages"> & {
  readonly chat: string;
  readonly owner: string;
  readonly zone: string;
  readonly older: ReadonlyArray<Older>;
  readonly open: ReadonlyArray<StoredOffer>;
}) =>
  `# Older notes that might be related

${jsonLines(older.map(({ pinned, ...note }) => ({ ...forModel(owner)(note), pinned })))}
${openOffers(open, zone)}
# The chat

${chat}

## Earlier messages

${chatLines(before, zone)}

## New messages

${chatLines(messages, zone)}`;

export const problemInText = ({
  text,
  matters_when: mattersWhen,
  true_from: from,
  true_until: until,
}: Pick<Draft, "text" | "matters_when" | "true_from" | "true_until">) => {
  if (text === null || text.trim() === "" || text.length > longestNote) {
    return `"text" must be 1 to ${longestNote} characters. It has ${text?.length ?? 0}.`;
  }
  if (mattersWhen === null || mattersWhen.trim() === "") {
    return `"matters_when" is missing.`;
  }
  if ([from, until].some((day) => day !== null && !isDay(day))) {
    return `"true_from" and "true_until" must be days like 2027-02-01.`;
  }
  if (from !== null && until !== null && from > until) {
    return `"true_until" is before "true_from".`;
  }

  return undefined;
};

export const problemWith = (
  draft: Draft,
  index: number,
  {
    before,
    people,
    older,
  }: Pick<Stretch, "before" | "people"> & {
    readonly older: ReadonlyArray<Older>;
  },
) => {
  const known = new Set(older.map(({ id }) => shortId(id)));
  const fresh = new Set(people.map(({ id }) => id));
  const sent = new Set([...before.filter(isPerson), ...people].map(({ id }) => id));
  const strangers = draft.from.filter((id) => !sent.has(id));
  const unknown = draft.replaces.filter((id) => !known.has(id));

  if (index >= mostNotes) {
    return `Write at most ${mostNotes} notes.`;
  }
  if (strangers.length > 0) {
    return `"from" can only have ids of messages people sent, not ${strangers.join(", ")}.`;
  }
  if (!draft.from.some((id) => fresh.has(id))) {
    return `"from" needs at least one of the new messages.`;
  }
  if (unknown.length > 0) {
    return `"replaces" can only have ids of the older notes, not ${unknown.join(", ")}.`;
  }
  if ((draft.how === "new") !== (draft.replaces.length === 0)) {
    return draft.how === "new"
      ? `"new" can't replace older notes.`
      : `"${draft.how}" needs an older note in "replaces".`;
  }
  if (draft.how === "same") {
    return undefined;
  }

  return problemInText(draft);
};

const Outdated = Schema.Struct({
  shown_by: Schema.String,
  how: Schema.Literals(["changed", "corrected"]),
  replaces: Schema.Array(Schema.String),
  text: Schema.String,
  matters_when: Schema.String,
  true_from: Schema.NullOr(Schema.String),
  true_until: Schema.NullOr(Schema.String),
});
type Outdated = typeof Outdated.Type;

export const Updates = Schema.Struct({ notes: Schema.Array(Outdated) });

export const comparersInstructions = `You keep notes about the people who talk to Lumkin, a personal assistant. New notes were just written from a group chat. You also get older notes from the owner's private chats that might be about the same things. The group can't see those, so they weren't updated.

Find the private notes that the new ones show are out of date or wrong, and write each one again. Most of the time there are none. Leave out a private note that's still true, even when a new note says the same or adds to it.

For each one, fill in:
- "shown_by": the id of the new note that shows it.
- "how": "changed" if the private note used to be true, or "corrected" if it was never right.
- "replaces": the ids of the private notes it takes over from.
${howToWrite}

Keep everything in the private note that's still true. Say no more than the notes do.`;

export const comparersMessage = (
  owner: string,
  fresh: ReadonlyArray<SourcedNote>,
  privateNotes: ReadonlyArray<SourcedNote>,
) => `# New notes from the group

${jsonLines(fresh.map(forModel(owner)))}

# Private notes

${jsonLines(privateNotes.map(forModel(owner)))}`;

export const problemWithUpdate = (update: Outdated, privateNotes: ReadonlyArray<SourcedNote>) =>
  update.replaces.length === 0 ||
  !update.replaces.every((id) => privateNotes.some((note) => shortId(note.id) === id))
    ? "It names a note it wasn't given."
    : problemInText(update);
