import { DateTime, Effect, Option, Schema } from "effect";

import {
  type Automation,
  CantAutomate,
  changeAutomation as change,
  createAutomation as create,
  deleteAutomation as remove,
  listAutomations as listIn,
  nextDue,
} from "#automations/automations.ts";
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
  description: `Sets something up to happen later, once: a reminder, or work you do then. What it has to say is sent in this thread, and nowhere else. ${wording}`,
  parameters: Schema.Struct({ name, instructions, at }),
  replay: "unsafe",
  run: (given, { threadId }) =>
    told(create(threadId, given)).pipe(
      Effect.flatMap(({ id, start }) =>
        Effect.map(shownTime(start), (time) =>
          text(`${given.name} is set for ${time}. Its id is ${id}.`),
        ),
      ),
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
        const lines = yield* Effect.forEach(yield* listIn(threadId), (automation) => {
          const due = nextDue(automation);
          const paused = automation.enabledAt === null;

          return paused || Option.isSome(due)
            ? Effect.map(shownTime(automation.trigger.start), (time) => [
                [
                  `${automation.id}: ${automation.name}`,
                  paused ? `paused, was for ${time}` : `for ${time}`,
                  ...(inMain ? [placeOf(automation)] : []),
                ].join(", ") + `. Instructions: ${automation.instructions}`,
              ])
            : Effect.succeed([]);
        });

        return text(lines.flat().join("\n") || "Nothing's set up.");
      }),
    ),
});

export const changeAutomation = makeTool({
  name: "change_automation",
  description: `Changes something that's set up: its name, instructions or time, or whether it's paused. Give only what changes. ${wording}`,
  parameters: Schema.Struct({
    id,
    name: Schema.optionalKey(name),
    instructions: Schema.optionalKey(instructions),
    at: Schema.optionalKey(at),
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  replay: "safe",
  run: ({ id, ...given }, { threadId }) =>
    told(change(threadId, id, given)).pipe(
      Effect.flatMap(({ name, trigger, enabledAt }) =>
        enabledAt === null
          ? Effect.succeed(text(`${name} is paused.`))
          : Effect.map(shownTime(trigger.start), (time) => text(`${name} is set for ${time}.`)),
      ),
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
