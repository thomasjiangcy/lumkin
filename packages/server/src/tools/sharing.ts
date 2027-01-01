import { Effect, Option, Schema } from "effect";

import { CannotReplace } from "#held/actions.ts";
import { sendFromRun } from "#automations/messages.ts";
import { CallFailed } from "#codemode/run.ts";
import { CantSchedule, groupCalled } from "#calendar/calendars.ts";
import { stopShowingEvent } from "#calendar/event-access.ts";
import { noteWithId, stopShowingNote } from "#notes/access.ts";
import { CannotShow, changeWords, showCard } from "#sharing/cards.ts";
import { sendMessage } from "./send-message.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const told = <A, E, R>(
  effect: Effect.Effect<A, E | CannotShow | CantSchedule | CallFailed | CannotReplace, R>,
) =>
  Effect.catch(effect, (error) => {
    if (error instanceof CannotShow || error instanceof CantSchedule) {
      return Effect.fail(new ToolFailed({ message: error.why }));
    }
    if (error instanceof CallFailed) {
      return Effect.fail(new ToolFailed({ message: error.message }));
    }
    return error instanceof CannotReplace
      ? Effect.fail(new ToolFailed({ message: "The owner answered that card just now." }))
      : Effect.die(error);
  });

const words = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(500));

export const showCardTool = makeTool({
  name: "thread__show_card",
  description:
    "Shows the owner a card that asks whether the group may know something. The group gets nothing unless they allow it. A card about one note shows the note itself, and allowing it lets the group use that note from then on, later changes included. Any other card shows your words, and the group gets only those. This ends your look.",
  parameters: Schema.Struct({
    words: Schema.optionalKey(words).annotate({
      description:
        "Leave it out for a card about one note. Otherwise, the one fact the group is missing, as a plain sentence from you that calls the owner by name, like “Ana is busy on Friday evening.” Only the fact: no greeting, answer, advice or plan, and never written as the owner. You'll put it in your own words for the group once they allow it. Leave out everything else you found, like what an event is, addresses, booking references and how you know.",
    }),
    why: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
      description:
        "Why it would help, for the owner, in one short sentence, like “Cy asked if everyone can make Friday.” The group never sees it.",
    }),
    from: Schema.NonEmptyArray(
      Schema.Struct({ kind: Schema.Literals(["note", "event", "email"]), id: Schema.String }),
    ).annotate({
      description:
        "Everything of the owner's that the words come from, with the ids you found. An event's is without its day, and an email's is its thread's. When one note says it, give only that note, and pick the one that says just what helps.",
    }),
    last_day: Schema.optionalKey(
      Schema.String.check(
        Schema.isPattern(/^\d{4}-\d\d-\d\d$/, { message: "Write a day, like 2026-12-25" }),
      ).annotate({
        description:
          "The last day the group could use it, like the day of the dinner. The card closes by itself after that. Leave it out when there's no such day.",
      }),
    ),
  }),
  replay: "safe",
  endsTurn: true,
  run: ({ last_day: lastDay, ...given }, { threadId, callId }) =>
    told(
      showCard(threadId, callId, { ...given, ...(lastDay === undefined ? {} : { lastDay }) }),
    ).pipe(Effect.as(text("The owner has the card."))),
});

export const tellOwner = makeTool({
  name: "thread__send_message",
  description:
    "Sends the owner a message that only they see, in their private chat. Only for when what the group is planning clashes with something you must not offer to share.",
  parameters: sendMessage.parameters,
  replay: "safe",
  endsTurn: true,
  run: ({ text: message }, { threadId, callId }) =>
    sendFromRun(threadId, callId, message).pipe(
      Effect.as(text("Sent.")),
      Effect.catch((error) =>
        error._tag === "CantSend"
          ? Effect.fail(new ToolFailed({ message: error.why }))
          : Effect.die(error),
      ),
    ),
});

export const updateCard = makeTool({
  name: "thread__update_card",
  description:
    "Changes the words on a card that asks the owner whether to share something with a group, when they ask for that. It shows them a new card in place of the old one. It never shares anything: only they can, by pressing a button on it. On a card about a note, the group then gets only the new words, not the note.",
  parameters: Schema.Struct({
    card: Schema.String.annotate({ description: "The card's id" }),
    words: words.annotate({
      description:
        "All the words the group would get, from you about the owner, calling them by name",
    }),
  }),
  replay: "safe",
  run: ({ card, words }, { threadId, callId }) =>
    told(changeWords(threadId, callId, card, words)).pipe(
      Effect.map((id) => ({
        content: text(
          `Showed the owner the new card. Its id is ${id}. Nothing is shared unless they press Allow. The card shows the words, so don't repeat them.`,
        ),
        held: id,
      })),
    ),
});

export const stopSharing = makeTool({
  name: "thread__stop_sharing",
  description:
    "Takes back a note or an event that the owner always lets a group use, when they ask. You can't use it in that group any more, but what was said there stays. For a whole calendar, use calendar__share.",
  parameters: Schema.Struct({
    kind: Schema.Literals(["note", "event"]),
    id: Schema.String.annotate({
      description: "Its id, from notes__search or calendar__list_events",
    }),
    group: Schema.String.annotate({ description: "Which group, by name" }),
  }),
  replay: "safe",
  run: ({ kind, id, group: name }) =>
    told(
      Effect.gen(function* () {
        const group = yield* groupCalled(name);
        const note = kind === "note" ? yield* noteWithId(id) : Option.none();
        const stopped =
          kind === "event"
            ? yield* stopShowingEvent(id, group.id)
            : Option.isSome(note) && (yield* stopShowingNote(note.value.id, group.id));

        if (!stopped) {
          return yield* new CannotShow({
            why: `The owner doesn't always let ${group.name} use a ${kind} ${id}. A note from what was said in that group stays with it.`,
          });
        }
        return text(`${group.name} can't use it any more.`);
      }),
    ),
});
