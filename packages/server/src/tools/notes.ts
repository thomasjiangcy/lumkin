import { Effect, Schema } from "effect";

import { shown } from "#notes/found.ts";
import { NotNoted, saveNote, searchNotes } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const isDate = (value: string) => {
  try {
    return Temporal.PlainDate.from(value).toString() === value;
  } catch {
    return false;
  }
};

const day = (description: string) =>
  Schema.optionalKey(
    Schema.String.check(
      Schema.makeFilter((value) => isDate(value) || "Expected a date like 2026-12-25"),
    ).annotate({ description }),
  );

export const saveNoteTool = makeTool({
  name: "notes__save",
  description:
    "Keeps a short note about the people here, so you know it in later chats. Use it when someone asks you to remember something, or tells you that something you noted is wrong or has changed. Put what you'd need at the same moment in one note, like who's in a family, and anything else in a note of its own. Never keep passwords, codes or card numbers. To say something to them at a time, use schedule__create_reminder instead. Don't mention notes to people: just say you'll remember.",
  parameters: Schema.Struct({
    text: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(300)).annotate({
      description:
        "One or two sentences that make sense on their own, like Mei is allergic to prawns and other shellfish, but fish is fine. Start with whose fact it is. Use names, and real dates instead of words like tomorrow. Say no more than they did.",
    }),
    matters_when: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(300)).annotate({
      description:
        "The situations where this should change what you say or do, finishing the sentence Matters when …, like choosing food or a restaurant for Mei.",
    }),
    messages: Schema.Array(Schema.Int)
      .check(Schema.isMinLength(1), Schema.isMaxLength(20))
      .annotate({ description: "The ids of the messages here that say it." }),
    true_from: day("When it becomes or became true, like 2027-02-01. Only if they said."),
    true_until: day(
      "The last day it's true. Only for something that will be over on a known day, like a trip.",
    ),
    replaces: Schema.optionalKey(
      Schema.Struct({
        notes: Schema.Array(Schema.String.check(Schema.isMinLength(8))).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(10),
        ),
        why: Schema.Literals(["changed", "wrong", "joined"]),
      }).annotate({
        description:
          "Notes this one takes over from, by the id in square brackets at the end of each, like 44be91c2. changed: they used to be true. wrong: they never were. joined: they're still true, and this note says all of it.",
      }),
    ),
    pinned: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "Whether to always have this in front of you here, whatever a message is about. true only for allergies and conditions that make ordinary advice dangerous, how someone wants to be answered, who their partner and children are, or when they say to always remember it. If left out, it's pinned when a note it replaces was.",
      }),
    ),
  }).check(
    Schema.makeFilter(
      ({ true_from: from, true_until: until }) =>
        from === undefined ||
        until === undefined ||
        from <= until ||
        "true_until is before true_from",
    ),
  ),
  replay: "unsafe",
  run: ({ matters_when: mattersWhen, true_from: from, true_until: until, ...note }, { threadId }) =>
    saveNote(threadId, { ...note, mattersWhen, from, until }).pipe(
      Effect.map((id) => text(`Saved as note ${shortId(id)}.`)),
      Effect.catch((error) =>
        error instanceof NotNoted
          ? Effect.fail(new ToolFailed({ message: error.why }))
          : Effect.die(error),
      ),
    ),
});

export const searchNotesTool = makeTool({
  name: "notes__search",
  description:
    "Searches what you've noted about the people here from earlier chats, by meaning, and returns the 8 closest notes, each with its id at the end in square brackets. Notes hold their plans, preferences, health, family, home, money and how they like things done. A note marked until isn't true anymore, but it answers questions about the past.",
  parameters: Schema.Struct({
    query: Schema.Trim.check(Schema.isMinLength(1)).annotate({
      description: "What you want to know, as a short question.",
    }),
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ query }, { threadId }) =>
    searchNotes(threadId, query, 8).pipe(
      Effect.map((notes) => text(notes.length === 0 ? "No notes." : notes.map(shown).join("\n"))),
      Effect.orDie,
    ),
});
