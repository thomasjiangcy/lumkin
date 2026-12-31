import { Duration, Effect, Schema } from "effect";

import {
  type Automation,
  calledBy,
  CantAutomate,
  createAutomation as create,
  createReminder as remind,
  createScript as schedule,
  deleteScheduled as remove,
  createEventReminder as remindBefore,
  listScheduled as listIn,
  updateAutomation as update,
  updateEventReminder as updateRemindBefore,
  updateReminder as updateRemind,
  updateScript as reschedule,
} from "#automations/automations.ts";
import { described, when } from "#automations/described.ts";
import { longestRun, mostPrinted } from "#automations/scripts.ts";
import { kindOf } from "#thread/kind.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
  description: "A few words they would call it by, like Bins reminder.",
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
  "Tell whoever asked what you'll do and when, in plain words. Never call it an automation to them.";
const scriptWording =
  "Tell whoever asked what will come and when, in plain words, and leave out the script unless they care about it.";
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
  description: `Sets up work for you to do later, once or again and again, like checking or summarising something. What it has to say goes to the group in a group, and anywhere else to wherever notifications.place says. For words you can write now, use schedule__create_reminder, and for what a script can put together without you, like a report from a service, schedule__create_script. ${wording}`,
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

const purpose = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(1000)).annotate({
  description:
    "What it's for and what it should do or post, in a few sentences to yourself. You'll need this when it fails and you have to fix it.",
});
const command = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
  description:
    "The command that runs it, exactly as in workspace__shell, like python3 planner-report.py. Keep the script itself in a file in the working folder.",
});

const postsOutput = Schema.Boolean.annotate({
  description:
    "True to post what it prints in the chat, like a report. When it prints nothing, nothing is posted. False for a job that only has to be done, like syncing a file: then nothing it prints is ever posted.",
});

export const createScript = makeTool({
  name: "schedule__create_script",
  description: `Runs a script of yours at a time, once or again and again, and can post what it prints, exactly as printed. It works without you, so it doesn't use the owner's plan. In a group it runs with the group's files and credentials and posts to the group, and anywhere else to wherever notifications.place says. It can't post anywhere else: for another group, they ask you there. First write the script, get what it needs with credentials__request, and try it with workspace__shell. It gets ${Duration.format(longestRun)}, and can post ${mostPrinted.toLocaleString("en")} characters, as plain text. LAST_RUN_AT holds when it last ran without failing, like 2026-12-28T01:00:00.000Z, and isn't set before that. Have it work out dates in the owner's time zone, not the machine's, and end with an error when something goes wrong: then you're asked to fix it. ${scriptWording}`,
  parameters: Schema.Struct({
    name,
    purpose,
    command,
    posts_output: postsOutput,
    at,
    repeats: repeating,
  }),
  replay: "unsafe",
  run: ({ posts_output, ...given }, { threadId }) =>
    told(
      Effect.gen(function* () {
        const made = yield* schedule(threadId, { ...given, postsOutput: posts_output });

        return text(`${given.name} is set for ${yield* when(made)}. Its id is ${made.id}.`);
      }),
    ),
});

export const updateScript = makeTool({
  name: "schedule__update_script",
  description: `Changes a script set up with schedule__create_script: its name, purpose, command, time or how it repeats, whether it posts what it prints, or whether it's paused. Give only what changes. To change what it does, edit its file. ${scriptWording}`,
  parameters: Schema.Struct({
    id,
    name: Schema.optionalKey(name),
    purpose: Schema.optionalKey(purpose),
    command: Schema.optionalKey(command),
    posts_output: Schema.optionalKey(postsOutput),
    at: Schema.optionalKey(at),
    repeats: newRepeats,
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  replay: "safe",
  run: ({ id, posts_output, ...given }, { threadId }) =>
    told(
      Effect.flatMap(
        reschedule(threadId, id, {
          ...given,
          ...(posts_output === undefined ? {} : { postsOutput: posts_output }),
        }),
        updated,
      ),
    ),
});

export const listScheduled = makeTool({
  name: "schedule__list",
  description:
    "Lists the reminders and other things set up to happen later, with each one's id, time, and message, instructions or script. In main and the owner's own chats it lists all the private ones, main also lists the groups', and elsewhere it lists only this thread's. Those made by you are ones you set up by yourself, without being asked. Leaves out what's already happened.",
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
  description: `Changes work set up with schedule__create_automation: its name, instructions, time or how it repeats, or whether it's paused. Give only what changes. For a script, use schedule__update_script. Anyone in a group can have you pause what you send there by yourself. ${wording}`,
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
    "Deletes a reminder or anything else that's set up, when they ask. It can't be brought back, only set up again.",
  parameters: Schema.Struct({ id }),
  replay: "unsafe",
  run: ({ id }, { threadId }) =>
    Effect.map(told(remove(threadId, id)), (name) => text(`${name} is deleted.`)),
});
