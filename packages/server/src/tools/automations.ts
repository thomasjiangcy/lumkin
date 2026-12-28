import { Effect, Schema } from "effect";

import {
  type Automation,
  calledBy,
  CantAutomate,
  createAutomation as create,
  createReminder as remind,
  deleteScheduled as remove,
  createEventReminder as remindBefore,
  listScheduled as listIn,
  updateAutomation as update,
  updateEventReminder as updateRemindBefore,
  updateReminder as updateRemind,
} from "#automations/automations.ts";
import { described, when } from "#automations/described.ts";
import { kindOf } from "#thread/kind.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
  description: "A few words the owner would call it by, like Bins reminder.",
});
const instructions = Schema.Trim.check(Schema.isMinLength(1)).annotate({
  description:
    "What to do when the time comes, as instructions to yourself. You'll see only the latest messages here, and where it's sent, so include everything else you'll need.",
});
const readOnly = Schema.Boolean.annotate({
  description:
    "True if the work is only looking things up and telling them, so that it can't change anything. False if it has to add, change, book or send something, or use the shell. It can't be changed later: set up a new one and delete the old one instead.",
});
const message = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
  description:
    "The words to send, just as the people it's for should read them, like Bins go out today.",
});
const at = Schema.String.annotate({
  description:
    "When, in the owner's time zone, like 2026-12-25T09:00. Check current_time first if they said something like tomorrow.",
});
const repeats =
  "How it repeats, as an iCalendar RRULE in capitals, like FREQ=WEEKLY;BYDAY=MO,TH, or FREQ=MONTHLY;BYMONTHDAY=-1 for the last day of each month. It counts from at.";
const id = Schema.String.annotate({ description: "Its id, from schedule__list." });

const wording =
  "Tell the owner what you'll do and when, in plain words. Never call it an automation to them.";
const repeating = Schema.optionalKey(
  Schema.String.annotate({ description: `${repeats} Leave it out for once only.` }),
);
const newRepeats = Schema.optionalKey(
  Schema.String.annotate({ description: `${repeats} Empty to stop it repeating.` }),
);

const told = <A, E, R>(effect: Effect.Effect<A, E | CantAutomate, R>) =>
  Effect.catch(effect, (error) =>
    error instanceof CantAutomate
      ? Effect.fail(new ToolFailed({ message: error.why }))
      : Effect.die(error),
  );

export const createReminder = makeTool({
  name: "schedule__create_reminder",
  description:
    "Sends a message at a time, once or again and again, exactly as you write it now. In a group it comes to the group, and anywhere else to wherever notifications.place says. It comes even when the owner's plan has run out. For anything that has to be looked up, checked or written at the time, use schedule__create_automation, and for before something on the calendar, schedule__create_event_reminder. Tell the owner when it'll come.",
  parameters: Schema.Struct({ message, at, repeats: repeating }),
  replay: "unsafe",
  run: (given, { threadId }) =>
    told(
      Effect.gen(function* () {
        const made = yield* remind(threadId, given);

        return text(`The reminder is set for ${yield* when(made)}. Its id is ${made.id}.`);
      }),
    ),
});

const updated = Effect.fnUntraced(function* (after: Automation) {
  const called = calledBy(after);

  return text(
    after.enabledAt === null
      ? `${called} is paused.`
      : `${called} is set for ${yield* when(after)}.`,
  );
});

const minutes = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40_320 })).annotate({
  description:
    "How many minutes before it starts, like 60 for an hour, or 1440 for a day. An all-day event starts at midnight.",
});
const besides = Schema.Trim.check(Schema.isMaxLength(2000)).annotate({
  description:
    "Anything to say besides, like Bring your insurance card. The event's title, time and place are added when it's sent, so leave them out: the event may move.",
});

export const createEventReminder = makeTool({
  name: "schedule__create_event_reminder",
  description:
    "Sends a message before an event on the calendar starts, or before every event. In a group it comes to the group, and anywhere else to wherever notifications.place says. It follows the event if that moves, and covers each date of a repeating one. For only one date of a repeating event, use schedule__create_reminder. Tell the owner when it'll come.",
  parameters: Schema.Struct({
    minutes,
    event: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "The event's id, from calendar__list_events. Leave it out for every event that takes up time.",
      }),
    ),
    message: Schema.optionalKey(besides),
  }),
  replay: "unsafe",
  run: (given, { threadId }) =>
    told(
      Effect.gen(function* () {
        const made = yield* remindBefore(threadId, given);

        return text(`The reminder is set for ${yield* when(made)}. Its id is ${made.id}.`);
      }),
    ),
});

export const updateEventReminder = makeTool({
  name: "schedule__update_event_reminder",
  description:
    "Changes a reminder made with schedule__create_event_reminder: how long before, its message, or whether it's paused. Give only what changes. To move the event itself, use calendar__update_event.",
  parameters: Schema.Struct({
    id,
    minutes: Schema.optionalKey(minutes),
    message: Schema.optionalKey(besides),
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  replay: "safe",
  run: ({ id, ...given }, { threadId }) =>
    told(Effect.flatMap(updateRemindBefore(threadId, id, given), updated)),
});

export const createAutomation = makeTool({
  name: "schedule__create_automation",
  description: `Sets up work for you to do later, once or again and again, like checking or summarising something. What it has to say goes to the group in a group, and anywhere else to wherever notifications.place says. For words you can write now, use schedule__create_reminder. ${wording}`,
  parameters: Schema.Struct({
    name,
    instructions,
    read_only: readOnly,
    at,
    repeats: repeating,
  }),
  replay: "unsafe",
  run: ({ read_only, ...given }, { threadId }) =>
    told(
      Effect.gen(function* () {
        const made = yield* create(threadId, { ...given, readOnly: read_only });

        return text(`${given.name} is set for ${yield* when(made)}. Its id is ${made.id}.`);
      }),
    ),
});

export const listScheduled = makeTool({
  name: "schedule__list",
  description:
    "Lists the reminders and other things set up to happen later, with each one's id, time, and message or instructions. In main and the owner's own chats it lists all the private ones, main also lists the groups', and elsewhere it lists only this thread's. Those made by you are ones you set up by yourself, without being asked. Leaves out what's already happened.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: (_, { threadId }) =>
    told(
      Effect.gen(function* () {
        const inMain = (yield* kindOf(threadId)) === "main";
        const lines = yield* described(yield* listIn(threadId), inMain);

        return text(lines.join("\n") || "Nothing's set up.");
      }),
    ),
});

export const updateReminder = makeTool({
  name: "schedule__update_reminder",
  description:
    "Changes a reminder: its message, time or how it repeats, or whether it's paused. Give only what changes.",
  parameters: Schema.Struct({
    id,
    message: Schema.optionalKey(message),
    at: Schema.optionalKey(at),
    repeats: newRepeats,
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  replay: "safe",
  run: ({ id, ...given }, { threadId }) =>
    told(Effect.flatMap(updateRemind(threadId, id, given), updated)),
});

export const updateAutomation = makeTool({
  name: "schedule__update_automation",
  description: `Changes work set up with schedule__create_automation: its name, instructions, time or how it repeats, or whether it's paused. Give only what changes. Anyone in a group can have you pause what you send there by yourself. ${wording}`,
  parameters: Schema.Struct({
    id,
    name: Schema.optionalKey(name),
    instructions: Schema.optionalKey(instructions),
    at: Schema.optionalKey(at),
    repeats: newRepeats,
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  replay: "safe",
  run: ({ id, ...given }, { threadId }) =>
    told(Effect.flatMap(update(threadId, id, given), updated)),
});

export const deleteScheduled = makeTool({
  name: "schedule__delete",
  description:
    "Deletes a reminder or anything else that's set up, when the owner asks. It can't be brought back, only set up again.",
  parameters: Schema.Struct({ id }),
  replay: "unsafe",
  run: ({ id }, { threadId }) =>
    Effect.map(told(remove(threadId, id)), (name) => text(`${name} is deleted.`)),
});
