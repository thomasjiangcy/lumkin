import { Clock, DateTime, Effect, Option, Schema } from "effect";

import {
  type Automation,
  CantAutomate,
  changeAutomation as change,
  createAutomation as create,
  deleteAutomation as remove,
  listAutomations as listIn,
  dueIn,
  ownersZone,
} from "#automations/automations.ts";
import { timesOf } from "#automations/repeats.ts";
import { kindOf } from "#thread/kind.ts";
import { readSettings } from "#settings.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
  description:
    "A few words the owner would call it by, like Bins reminder. It heads each message it sends.",
});
const instructions = Schema.Trim.check(Schema.isMinLength(1)).annotate({
  description:
    "What to do when the time comes, as instructions to yourself. You won't see this thread then, so include everything you'll need.",
});
const at = Schema.String.annotate({
  description:
    "When, in the owner's time zone, like 2026-12-25T09:00. Check current_time first if they said something like tomorrow.",
});
const repeats =
  "How it repeats, as an iCalendar RRULE in capitals, like FREQ=WEEKLY;BYDAY=MO,TH, or FREQ=MONTHLY;BYMONTHDAY=-1 for the last day of each month. It counts from at.";
const id = Schema.Int.annotate({ description: "Its id, from list_automations." });

const wording =
  "Tell the owner what you'll do and when, in plain words. Never call it an automation to them.";

const shownTime = Effect.fnUntraced(function* (time: number) {
  const zone = (yield* Effect.orDie(readSettings()))["locale.time_zone"];
  const at = DateTime.makeUnsafe(time);

  return Option.match(DateTime.setZoneNamed(at, zone), {
    onNone: () => DateTime.formatIso(at),
    onSome: DateTime.formatIsoZoned,
  });
});

type Timed = Pick<Automation, "trigger" | "enabledAt" | "lastDue">;

const when = Effect.fnUntraced(function* (automation: Timed) {
  const zone = yield* ownersZone;
  const { due, next } = dueIn(automation, zone, yield* Clock.currentTimeMillis);
  const first = due ?? next;

  if (first === undefined) {
    return undefined;
  }
  const { trigger } = automation;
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

export const createAutomation = makeTool({
  name: "create_automation",
  description: `Sets something up to happen later, once or again and again: a reminder, or work you do then. What it has to say is sent in this thread, and nowhere else. ${wording}`,
  parameters: Schema.Struct({
    name,
    instructions,
    at,
    repeats: Schema.optionalKey(
      Schema.String.annotate({ description: `${repeats} Leave it out for once only.` }),
    ),
  }),
  replay: "unsafe",
  run: (given, { threadId }) =>
    told(
      Effect.gen(function* () {
        const made = yield* create(threadId, given);

        return text(`${given.name} is set for ${yield* when(made)}. Its id is ${made.id}.`);
      }),
    ),
});

export const listAutomations = makeTool({
  name: "list_automations",
  description:
    "Lists what's set up to happen later, with each one's id, name, time and instructions. In main it lists all of them, and elsewhere only this thread's. Leaves out what's already happened.",
  parameters: noArguments,
  replay: "safe",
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
              `${automation.id}: ${automation.name}`,
              paused ? "paused" : `for ${time}`,
              ...(trigger.kind === "repeat"
                ? [`repeats ${trigger.rule} from ${trigger.start}`]
                : paused
                  ? [`was for ${yield* shownTime(trigger.start)}`]
                  : []),
              ...(inMain ? [placeOf(automation)] : []),
            ];

            return [`${about.join(", ")}. Instructions: ${automation.instructions}`];
          }),
        );

        return text(lines.flat().join("\n") || "Nothing's set up.");
      }),
    ),
});

export const changeAutomation = makeTool({
  name: "change_automation",
  description: `Changes something that's set up: its name, instructions, time or how it repeats, or whether it's paused. Give only what changes. ${wording}`,
  parameters: Schema.Struct({
    id,
    name: Schema.optionalKey(name),
    instructions: Schema.optionalKey(instructions),
    at: Schema.optionalKey(at),
    repeats: Schema.optionalKey(
      Schema.String.annotate({ description: `${repeats} Empty to stop it repeating.` }),
    ),
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  replay: "safe",
  run: ({ id, ...given }, { threadId }) =>
    told(
      Effect.gen(function* () {
        const after = yield* change(threadId, id, given);

        return text(
          after.enabledAt === null
            ? `${after.name} is paused.`
            : `${after.name} is set for ${yield* when(after)}.`,
        );
      }),
    ),
});

export const deleteAutomation = makeTool({
  name: "delete_automation",
  description:
    "Deletes something that's set up, when the owner asks. It can't be brought back, only set up again.",
  parameters: Schema.Struct({ id }),
  replay: "unsafe",
  run: ({ id }, { threadId }) =>
    Effect.map(told(remove(threadId, id)), (name) => text(`${name} is deleted.`)),
});
