import { DateTime, Schema } from "effect";

import { isPerson, type Line, type nextStretch } from "./chat.ts";
import { isDay } from "./day.ts";
import type { Found } from "./found.ts";
import { alwaysMatters, longestNote, mattersWhen, neverNoted, onItsOwn } from "./rules.ts";
import { shortId } from "./short-id.ts";

const mostNotes = 10;

const Draft = Schema.Struct({
  how: Schema.Literals(["new", "same", "joins", "changed", "corrected"]),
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
});
export type Written = typeof Written.Type;

export const writersInstructions = `You keep notes about the people who talk to Lumkin, a personal assistant. Lumkin reads them in later chats, where it can't see this one. You get the new messages from one chat, a few earlier ones so you can follow them, and older notes that might be related. Write notes only about what people say in the new messages.

Write a note when a later answer would be wrong or clearly worse without it. That means lasting facts and dated plans about the people and their lives, and how they want Lumkin to work. Most chats need no notes.

Don't note:
- jokes, guesses, or ideas they haven't settled on
- what only matters today
- what only Lumkin, a web page or a forwarded message says, unless a person relies on it
- what Lumkin already keeps somewhere else. "tools_used" on its messages lists the tools it used. What it created or changed that way is kept. If "tools_used" is empty, nothing was, whatever Lumkin said. Still note any lasting fact that came up along the way.
- ${neverNoted}

Each note holds everything about one thing that would be needed at the same moment, and nothing that would be needed at another. Keep the details and conditions that would change an answer. If people disagree, say who thinks what.

For each note, fill in:
- "text": ${onItsOwn} At most ${longestNote} characters.
- "from": the ids of the messages people sent that say it.
- "true_from" and "true_until": days like 2027-02-01, only when they give a date. Anything that will be over on a known day needs "true_until".
- "how", compared with the older notes:
  - "new": none of them covers it.
  - "same": an older note already says it. Leave "text" and the rest null.
  - "joins": an older note is still true and belongs in the same note. Write one note that says both.
  - "changed": an older note used to be true. Write how things are now, keeping what's still true.
  - "corrected": an older note was never right. Write the right version.
- "replaces": the ids of the older notes it repeats or takes over from.
- "matters_when": ${mattersWhen}
- "pinned": true only for what Lumkin must never miss about the people who talk to it, their partner and their children: ${alwaysMatters}, or when they say to always remember it.

Put every new message a person sent in some note's "from" or in "skipped", with a few words on why.`;

type Older = Found & { readonly pinned: boolean };

type Stretch = NonNullable<ReturnType<typeof nextStretch>>;

const jsonLines = (lines: ReadonlyArray<object>) =>
  lines.length === 0 ? "none" : lines.map((line) => JSON.stringify(line)).join("\n");

const minute = (time: number, zone: string) =>
  DateTime.formatIsoOffset(DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(time), zone))
    .slice(0, 16)
    .replace("T", " ");

export const writersMessage = ({
  chat,
  zone,
  older,
  before,
  messages,
}: Pick<Stretch, "before" | "messages"> & {
  readonly chat: string;
  readonly zone: string;
  readonly older: ReadonlyArray<Older>;
}) => {
  const shown = ({ id, at, from, forwarded_from, text, tools_used }: Line) => ({
    id,
    at: minute(at, zone),
    from,
    forwarded_from,
    text,
    tools_used,
  });

  return `# Older notes that might be related

${jsonLines(
  older.map(({ id, text, from, until, pinned }) => ({
    id: shortId(id),
    text,
    true_from: from,
    true_until: until,
    pinned,
  })),
)}

# The chat

${chat}

## Earlier messages

${jsonLines(before.map(shown))}

## New messages

${jsonLines(messages.map(shown))}`;
};

export const askedAgain = (message: string, written: Written, problems: ReadonlyArray<string>) =>
  `${message}

# Your last answer

${JSON.stringify(written)}

# What's wrong with it

${problems.join("\n")}

Fix these, and give the whole answer again.`;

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
  const { text, true_from: from, true_until: until } = draft;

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
  if (text === null || text.trim() === "" || text.length > longestNote) {
    return `"text" must be 1 to ${longestNote} characters. It has ${text?.length ?? 0}.`;
  }
  if (draft.matters_when === null || draft.matters_when.trim() === "") {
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
