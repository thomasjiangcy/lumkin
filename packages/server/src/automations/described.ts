import { Clock, DateTime, Effect, Option } from "effect";

import { ownersZone, readSettings } from "#settings.ts";
import { type Automation, dueIn, eventsDue, farthest, timesIn } from "./automations.ts";

const shownTime = Effect.fnUntraced(function* (time: number) {
  const zone = (yield* Effect.orDie(readSettings()))["locale.time_zone"];
  const at = DateTime.makeUnsafe(time);

  return Option.match(DateTime.setZoneNamed(at, zone), {
    onNone: () => DateTime.formatIso(at),
    onSome: DateTime.formatIsoZoned,
  });
});

type Timed = Pick<Automation, "id" | "trigger" | "enabledAt" | "lastDue" | "threadId">;

export const when = Effect.fnUntraced(function* (automation: Timed) {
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
  const { due, next, lost } = dueIn(automation, zone, now);
  const first = due ?? next;

  if (lost) {
    return "a time that can't be worked out";
  }

  if (first === undefined) {
    return undefined;
  }

  return (yield* Effect.forEach(timesIn(trigger, zone, first), shownTime)).join(", then ");
});

const whenLooking = (look: Automation) =>
  look.trigger.kind === "private-looks"
    ? `looking through the owner's own things after you reply in the group ${look.groupName ?? "chat"}, for something worth asking them to share there`
    : look.private
      ? "looking across everything at 8:00 and 18:00, when something urgent comes in, and after a private chat"
      : "looking at the group's chat each time it goes quiet";

const placeOf = ({ main, audience, provider, chat }: Automation) =>
  main
    ? "set up in main"
    : audience === null
      ? "set up in a thread off main"
      : audience === "private"
        ? `set up in the owner's own ${provider} chat`
        : `set up in the group ${chat ?? "on " + provider}`;

export const described = Effect.fnUntraced(function* (
  automations: ReadonlyArray<Automation>,
  withPlaces: boolean,
) {
  const lines = yield* Effect.forEach(automations, (automation) =>
    Effect.gen(function* () {
      const paused = automation.enabledAt === null;
      const { trigger } = automation;
      const time =
        trigger.kind === "looks" || trigger.kind === "private-looks"
          ? whenLooking(automation)
          : yield* when(automation);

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
        ...(automation.madeBy === "lumkin"
          ? ["made by you"]
          : automation.readOnly
            ? ["read only"]
            : []),
        ...(automation.postsOutput === null
          ? []
          : [automation.postsOutput ? "posts what it prints" : "runs quietly"]),
        ...(withPlaces ? [placeOf(automation)] : []),
        ...(automation.guestAsked ? [`asked for by ${automation.guestAsked}`] : []),
      ];

      return [
        automation.message !== null
          ? `${about.join(", ")}. Message: ${JSON.stringify(automation.message)}`
          : automation.command !== null
            ? `${about.join(", ")}. Runs: ${JSON.stringify(automation.command)}. It's for: ${automation.instructions}`
            : `${about.join(", ")}. Instructions: ${automation.instructions}`,
      ];
    }),
  );

  return lines.flat();
});
