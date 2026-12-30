import { Effect, Option } from "effect";

import type { Sharing } from "@lumkin/api";
import { type Level as CalendarLevel, shareCalendar } from "#calendar/calendars.ts";
import { isOperator } from "#control/members.ts";
import { NookSetups } from "#external/nook-setups.ts";
import { Member } from "#member/member.ts";
import { type Level, type Nook, nooksOf } from "#nooks/nooks.ts";
import { CantShare, shareNook } from "#nooks/sharing.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, failAsk, shareAsked } from "#thread/asks.ts";

const oneLine = (words: string) => words.replace(/\s+/g, " ");

export const sees: Record<CalendarLevel, string> = {
  busy: "sees only when the owner is busy",
  details: "sees what's on it",
  edit: "can add and change events",
};

export const giveCalendar = Effect.fn("sharing.giveCalendar")(function* (
  threadId: string,
  given: Parameters<typeof shareCalendar>[1],
) {
  const { calendar, group } = yield* shareCalendar(threadId, given);

  return given.level === "none"
    ? `${oneLine(group.name)} can't see ${oneLine(calendar.name)} now.`
    : `For ${oneLine(calendar.name)}, ${oneLine(group.name)} now ${sees[given.level]}${given.newEventsHere === true ? ", and its new events go there" : ""}.`;
});

const canNow = {
  see: "can see what's in it",
  use: "can see and change what's in it",
  change: "can change what's in it and have the nook itself changed",
} satisfies Record<Level, string>;

const toldInGroup = Effect.fnUntraced(function* ({
  name,
  provider,
  unposted,
}: {
  readonly name: string;
  readonly provider: string;
  readonly unposted: boolean;
}) {
  if (!unposted) {
    return "They haven't been told about this change.";
  }
  if (yield* (yield* NookSetups).isDone(provider)) {
    return `It's being posted in ${name} now, with a way to open it.`;
  }
  return (yield* isOperator)
    ? `It isn't posted in ${name} yet: there's one thing to set up first, only once. You've sent them the steps in their own chat on that app, and it's posted in ${name} by itself once that's done.`
    : `It isn't posted in ${name} yet: whoever set up this Lumkin has one thing to set up first. You've asked them, and it's posted in ${name} by itself once that's done.`;
});

export const giveNook = Effect.fn("sharing.giveNook")(function* (
  nook: Pick<Nook, "id" | "name">,
  person: string,
  level: Level | null,
) {
  const shared = yield* shareNook(nook, person, level);

  if (level === null) {
    return `${nook.name} isn't shared with ${shared.name} any more.`;
  }
  return shared.kind === "group"
    ? `Everyone in ${shared.name} ${canNow[level]}, by opening it there or asking you. Those with a Lumkin here also have it among their nooks. ${yield* toldInGroup(shared)}`
    : `${shared.name} ${canNow[level]}. It's among their nooks now, and their Lumkin can use it too. They haven't been told.`;
});

const give = Effect.fnUntraced(function* (
  threadId: string,
  { what, with: who }: typeof Sharing.Type,
) {
  if (what.kind === "calendar") {
    const { id, level, newEventsHere } = what;

    return yield* giveCalendar(threadId, { calendar: id, group: who.id, level, newEventsHere });
  }
  const nook = (yield* nooksOf((yield* Member).id)).find(({ id }) => id === what.id);

  return nook === undefined
    ? yield* new CantShare({ why: `${what.name} isn't there any more.` })
    : yield* giveNook(nook, who.id, what.level);
});

const notShared = (threadId: string, toolCallId: string, why: string) =>
  Effect.as(
    failAsk(threadId, toolCallId, `The owner allowed it, but it couldn't be shared. ${why}`),
    "failed" as const,
  );

export const allowShare = Effect.fn("sharing.allow")(function* (
  threadId: string,
  toolCallId: string,
) {
  const asked = yield* shareAsked(threadId, toolCallId);

  if (Option.isNone(asked)) {
    return "gone";
  }
  const outcome = yield* give(threadId, asked.value).pipe(
    Effect.flatMap((result) => acceptAsk(threadId, toolCallId, `The owner allowed it. ${result}`)),
    Effect.as("shared" as const),
    Effect.catchTags({
      CantShare: ({ why }) => notShared(threadId, toolCallId, why),
      CantSchedule: ({ why }) => notShared(threadId, toolCallId, why),
    }),
  );
  yield* carryOn(threadId);

  return outcome;
});
