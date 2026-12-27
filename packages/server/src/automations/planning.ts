import { Schema } from "effect";

import { chatLines, minute } from "#prompt/json-lines.ts";
import type { Line } from "#thread/chat.ts";

export const longestName = 60;

const Change = Schema.Struct({
  do: Schema.Literals(["add", "change", "cancel"]),
  id: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  instructions: Schema.NullOr(Schema.String),
  at: Schema.NullOr(Schema.String),
});
export type Change = typeof Change.Type;

export const Plan = Schema.Struct({ changes: Schema.Array(Change) });
export type Plan = typeof Plan.Type;

export const plannersInstructions = `You are Lumkin, a personal assistant. A thread you're in has just gone quiet. Decide whether to come back to anything in it later, without being asked.

Set something up only when there's a later moment that matters to the people here, and coming back then would help them. Most of the time there's nothing.

You're shown what's already set up. Change or cancel what you made instead of adding another. Leave what the owner made alone, and don't repeat what it covers. If something has been asked and nobody answered, don't plan to ask again.

For each change, fill in:
- "do": "add" to set something up, "change" to change what you made, or "cancel" to delete what you made.
- "id": the id of what you made. Leave it null for "add".
- "name": a few words the people here would call it by, at most ${longestName} characters. It heads any message you send then.
- "instructions": written to yourself: what to find out, and what would make it worth a message. You'll see the thread's latest messages and be able to look things up then, but not change anything.
- "at": when, in the owner's time zone, like 2026-12-25T09:00.

For "change", leave what stays the same null. For "cancel", leave everything but "id" null.`;

export const plannersMessage = ({
  now,
  zone,
  chat,
  upcoming,
  before,
  messages,
}: {
  readonly now: number;
  readonly zone: string;
  readonly chat: string;
  readonly upcoming: ReadonlyArray<string>;
  readonly before: ReadonlyArray<Line>;
  readonly messages: ReadonlyArray<Line>;
}) => `It's ${weekday(now, zone)} ${minute(now, zone)} in ${zone}.

# What's already set up here

${upcoming.join("\n") || "Nothing."}

# The thread

${chat}

## Earlier messages

${chatLines(before, zone)}

## New messages

${chatLines(messages, zone)}`;

const weekday = (time: number, zone: string) =>
  new Intl.DateTimeFormat("en", { weekday: "long", timeZone: zone }).format(time);

const missing = (value: string | null) => value === null || value.trim() === "";

export const problemWith = ({ do: act, id, name, instructions, at }: Change) => {
  if (act === "add") {
    if ([name, instructions, at].some(missing)) {
      return `"add" needs "name", "instructions" and "at".`;
    }
  } else if (missing(id)) {
    return `"${act}" needs the "id" of what you made.`;
  }

  return name !== null && name.trim().length > longestName
    ? `"name" can be at most ${longestName} characters.`
    : undefined;
};
