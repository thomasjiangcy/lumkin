import { Clock, DateTime, Effect, Option, Schema } from "effect";

import {
  type Automation,
  calledBy,
  CantAutomate,
  createAutomation as create,
  createReminder as remind,
  deleteScheduled as remove,
  createEventReminder as remindBefore,
  dueIn,
  eventsDue,
  farthest,
  listScheduled as listIn,
  ownersZone,
  updateAutomation as update,
  updateEventReminder as updateRemindBefore,
  updateReminder as updateRemind,
} from "#automations/automations.ts";
import { timesOf } from "#repeats.ts";
import { kindOf } from "#thread/kind.ts";
import { readSettings } from "#settings.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
  description:
    "A few words the owner would call it by, like Bins reminder. It heads each message it sends.",
});
const instructions = Schema.Trim.check(Schema.isMinLength(1)).annotate({
  description:
    "What to do when the time comes, as instructions to yourself. You'll see only this thread's latest messages then, so include everything else you'll need.",
});
const readOnly = Schema.Boolean.annotate({
  description:
    "True if the work is only looking things up and telling them, so that it can't change anything. False if it has to add, change, book or send something, or use the shell. It can't be changed later: set up a new one and delete the old one instead.",
});
const message = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
  description:
    "The words to send, just as the people in this thread should read them, like Bins go out today.",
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

const shownTime = Effect.fnUntraced(function* (time: number) {
  const zone = (yield* Effect.orDie(readSettings()))["locale.time_zone"];
  const at = DateTime.makeUnsafe(time);

  return Option.match(DateTime.setZoneNamed(at, zone), {
    onNone: () => DateTime.formatIso(at),
    onSome: DateTime.formatIsoZoned,
  });
});

type Timed = Pick<Automation, "id" | "trigger" | "enabledAt" | "lastDue" | "threadId">;

const when = Effect.fnUntraced(function* (automation: Timed) {
  const zone = yield* ownersZone;
  const now = yield* Clock.currentTimeMillis;
  const { trigger } = automation;

  if (trigger.kind === "before-event") {
    const { due, next } = yield* eventsDue(automation, zone, now, farthest);
    const soonest = due[0] ?? next;
    const before = `${trigger.minutes} minutes before`;

    return soonest === undefined
      ? trigger.events === null
        ? `${before} every event`
        : undefined
      : `${before} ${trigger.events === null ? "every event, next " : ""}${soonest.event.title}, at ${yield* shownTime(soonest.dueAt)}`;
  }
  const { due, next } = dueIn(automation, zone, now);
  const first = due ?? next;

  if (first === undefined) {
    return undefined;
  }
  const second = trigger.kind === "repeat" ? timesOf(trigger, zone).after(first) : undefined;

  return second === undefined
    ? yield* shownTime(first)
    : `${yield* shownTime(first)}, then ${yield* shownTime(second)}`;
});

const told = <A, E, R>(effect: Effect.Effect<A, E | CantAutomate, R>) =>
  Effect.catch(effect, (error) =>
    error instanceof CantAutomate
      ? Effect.fail(new ToolFailed({ message: error.why }))
      : Effect.die(error),
  );

const placeOf = ({ main, audience, provider, chat }: Automation) =>
  main
    ? "in main"
    : audience === null
      ? "in a thread off main"
      : audience === "private"
        ? `in the owner's own ${provider} chat`
        : `in the group ${chat ?? "on " + provider}`;

export const createReminder = makeTool({
  name: "schedule__create_reminder",
  description:
    "Sends a message in this thread at a time, once or again and again, exactly as you write it now. It comes even when the owner's plan has run out. For anything that has to be looked up, checked or written at the time, use schedule__create_automation, and for before something on the calendar, schedule__create_event_reminder. Tell the owner when it'll come.",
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
    "Sends a message in this thread before an event on the calendar starts, or before every event. It follows the event if that moves, and covers each date of a repeating one. For only one date of a repeating event, use schedule__create_reminder. Tell the owner when it'll come.",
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
  description: `Sets up work for you to do later, once or again and again, like checking or summarising something. What it has to say is sent in this thread, and nowhere else. For words you can write now, use schedule__create_reminder. ${wording}`,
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
    "Lists the reminders and other things set up to happen later, with each one's id, time, and message or instructions. In main it lists all of them, and elsewhere only this thread's. Leaves out what's already happened.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: (_, { threadId }) =>
    told(
      Effect.gen(function* () {
        const inMain = (yield* kindOf(threadId)) === "main";
        const lines = yield* Effect.forEach(yield* listIn(threadId), (automation) =>
          Effect.gen(function* () {
            const paused = automation.enabledAt === null;
            const time = yield* when(automation);
            const { trigger } = automation;

            if (!paused && time === undefined) {
              return [];
            }
            const about = [
              `${automation.id}: ${automation.name ?? "reminder"}`,
              paused ? "paused" : `for ${time}`,
              ...(trigger.kind === "repeat"
                ? [`repeats ${trigger.rule} from ${trigger.start}`]
                : paused && trigger.kind === "time"
                  ? [`was for ${yield* shownTime(trigger.start)}`]
                  : []),
              ...(automation.readOnly ? ["read only"] : []),
              ...(inMain ? [placeOf(automation)] : []),
            ];

            return [
              automation.message === null
                ? `${about.join(", ")}. Instructions: ${automation.instructions}`
                : `${about.join(", ")}. Message: ${JSON.stringify(automation.message)}`,
            ];
          }),
        );

        return text(lines.flat().join("\n") || "Nothing's set up.");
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
  description: `Changes work set up with schedule__create_automation: its name, instructions, time or how it repeats, or whether it's paused. Give only what changes. ${wording}`,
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
