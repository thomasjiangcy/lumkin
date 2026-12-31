import { randomUUID } from "node:crypto";

import { Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { giveTo, waitingArrivals } from "#arrivals/waiting.ts";
import { type Automation, isForLooks, remove } from "#automations/automations.ts";
import { startRun } from "#automations/start.ts";
import { dayAfter, today } from "#calendar/times.ts";
import { listEvents } from "#calendar/events.ts";
import { idIn } from "#connections/accounts.ts";
import { Member } from "#member/member.ts";
import { nooksOf } from "#nooks/nooks.ts";
import { offeredThisWeek } from "#offers/habit.ts";
import { heldOffers } from "#offers/made.ts";
import { offerableIn } from "#offers/offerable.ts";
import { readSettings } from "#settings.ts";
import { pause } from "#thread/chat.ts";
import { chatsSinceLook, latestMessages, seenChats } from "./chats.ts";
import { isLook, lastLook, toldBefore } from "./looks.ts";
import { groupLookRequest, lookRequest } from "./request.ts";
import { dueNow, inTheDay, nextSetTime, type Reason, whysOf } from "./times.ts";

const grouped = Duration.toMillis("10 minutes");
const whileRunning = Duration.toMillis("1 minute");

const readEvents = (threadId: string, now: number, zone: string) => {
  const from = today(now, zone);

  return listEvents(threadId, { from, to: dayAfter(from) }).pipe(
    Effect.map(({ events }) => events),
    Effect.catchTag("CantSchedule", () => Effect.succeed([])),
  );
};

interface Own extends Automation {
  readonly start: number;
}

const ownTimes = (all: ReadonlyArray<Automation>, look: Automation) =>
  all.flatMap((automation): ReadonlyArray<Own> => {
    const { trigger } = automation;

    return trigger.kind !== "time" ||
      !isForLooks(automation) ||
      (look.private ? !automation.private : automation.threadId !== look.threadId) ||
      automation.enabledAt === null
      ? []
      : [{ ...automation, start: trigger.start }];
  });

const whyAgain = ({ instructions }: Own) => ({
  why:
    instructions === null
      ? "It's time for a message you held."
      : `You set this time to look again: ${instructions}`,
});

const heldIn = (own: ReadonlyArray<Own>, offered: ReadonlySet<string>) =>
  own.flatMap(({ id, message, createdAt, start }) =>
    message === null
      ? []
      : [{ heldAt: createdAt, until: start, offer: offered.has(id), text: message }],
  );

const took = Effect.fnUntraced(function* (runId: string, taken: ReadonlyArray<Own>, now: number) {
  const sql = yield* SqlClient.SqlClient;

  for (const { id, start } of taken) {
    yield* sql`insert into automation_runs ${sql.insert({
      id: randomUUID(),
      automation_id: id,
      due_at: start,
      cause: `look:${runId}`,
      created_at: now,
    })}`;
  }
});

const lookInGroup = Effect.fnUntraced(function* (
  look: Automation,
  all: ReadonlyArray<Automation>,
  zone: string,
  now: number,
) {
  const last = yield* lastLook(look);
  const since = Math.max(last.at, look.enabledAt ?? now);
  const chats = yield* chatsSinceLook(look);
  const own = ownTimes(all, look);
  const reasons: ReadonlyArray<Reason> = [
    ...(last.failed
      ? [{ at: nextSetTime(since, zone), why: "You couldn't finish the last time you looked." }]
      : []),
    ...chats.map(({ lastAt }) => ({
      at: Math.max(inTheDay(lastAt + pause, zone), since + 1),
      why: "The chat has just gone quiet.",
    })),
    ...own.map((time) => ({
      at: time.start > since ? inTheDay(time.start, zone) : nextSetTime(since, zone),
      ...whyAgain(time),
    })),
  ];
  const due = reasons.filter(({ at }) => at <= now);
  const later = reasons.map(({ at }) => at).filter((at) => at > now);

  if (due.length === 0) {
    return { later };
  }
  if (look.running) {
    return { later: [now + whileRunning] };
  }
  const { told, first } = yield* toldBefore(look);
  const { runId, threadId } = yield* startRun(look.id, Math.min(...due.map(({ at }) => at)), now, {
    text: groupLookRequest({
      id: look.id,
      now,
      zone,
      instructions: look.instructions ?? "",
      why: whysOf(due),
      first,
    }),
    recent: yield* latestMessages(look),
    arrivals: { told, new: [] },
  });

  yield* seenChats(chats);
  yield* took(
    runId,
    own.filter(({ start }) => start <= now),
    now,
  );

  return { started: threadId, later };
});

const lookAcross = Effect.fnUntraced(function* (
  look: Automation,
  all: ReadonlyArray<Automation>,
  zone: string,
  now: number,
) {
  const last = yield* lastLook(look);
  const since = Math.max(last.at, look.enabledAt ?? now);
  const arrivals = yield* waitingArrivals();
  const chats = yield* chatsSinceLook(look);
  const events = yield* readEvents(look.threadId, now, zone);
  const own = ownTimes(all, look);
  const soon = (time: number) => Math.max(inTheDay(time, zone), since + 1);
  const reasons: ReadonlyArray<Reason> = [
    ...(events.length > 0 || last.failed ? [{ at: nextSetTime(since, zone) }] : []),
    ...arrivals.map(({ sortedAs, createdAt }) =>
      sortedAs === "soon"
        ? { at: soon(createdAt + grouped), why: "Something came in that might need them soon." }
        : { at: nextSetTime(Math.max(createdAt, since), zone) },
    ),
    ...chats.map(({ lastAt }) => ({
      at: soon(lastAt + pause),
      why: "A private chat with them has just gone quiet.",
    })),
    ...own.map((time) => ({
      at: time.start > since ? inTheDay(time.start, zone) : nextSetTime(since, zone),
      ...whyAgain(time),
    })),
  ];
  const due = dueNow(reasons, now, zone);
  const next = nextSetTime(now, zone);

  if (due === undefined) {
    return { later: [next, ...reasons.map(({ at }) => at)] };
  }
  if (look.running) {
    return { later: [now + whileRunning] };
  }
  const { told, first } = yield* toldBefore(look);
  const offered = yield* heldOffers;
  const taken = own.filter(({ start }) => start <= now);
  const { runId, threadId } = yield* startRun(look.id, due.at, now, {
    text: lookRequest({
      id: look.id,
      now,
      zone,
      instructions: look.instructions ?? "",
      why: due.why,
      next,
      due: heldIn(taken, offered),
      held: heldIn(
        own.filter(({ start }) => start > now),
        offered,
      ),
      events,
      nooks: yield* nooksOf((yield* Member).id),
      offerable: (yield* offeredThisWeek) ? [] : yield* offerableIn(look.threadId, "automation"),
      first,
    }),
    recent: yield* latestMessages(look),
    arrivals: {
      told,
      new: arrivals.map(({ externalId, source, account, sender, arrivedAt, title, text }) => ({
        id: source === "email" ? idIn(account, externalId) : externalId,
        source,
        account,
        from: sender,
        at: arrivedAt,
        title,
        text,
      })),
    },
  });

  if (arrivals.length > 0) {
    yield* giveTo(runId, arrivals);
  }
  yield* seenChats(chats);
  yield* took(runId, taken, now);

  return { started: threadId, later: [next] };
});

const skipOwnTimes = Effect.fnUntraced(function* (
  look: Automation,
  all: ReadonlyArray<Automation>,
  now: number,
) {
  const own = ownTimes(all, look);

  yield* Effect.forEach(
    own.filter(({ start }) => start <= now),
    ({ id }) => remove(id),
    { discard: true },
  );

  return { later: own.map(({ start }) => start).filter((at) => at > now) };
});

export const lookIfDue = Effect.fn("looks.lookIfDue")(function* (
  all: ReadonlyArray<Automation>,
  zone: string,
  now: number,
) {
  const { "schedule.unasked": wanted } = yield* readSettings();

  const next = (look: Automation) => {
    if (!wanted || look.enabledAt === null || (!look.private && look.blocked)) {
      return skipOwnTimes(look, all, now);
    }

    return look.private ? lookAcross(look, all, zone, now) : lookInGroup(look, all, zone, now);
  };
  const looks: Array<{ readonly started?: string; readonly later: ReadonlyArray<number> }> = [];

  for (const look of all.filter(isLook)) {
    looks.push(yield* next(look));
  }

  return looks;
});
