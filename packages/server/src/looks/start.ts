import { randomUUID } from "node:crypto";

import { Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { giveTo, waitingArrivals } from "#arrivals/waiting.ts";
import { type Automation, isForLooks } from "#automations/automations.ts";
import { startRun } from "#automations/start.ts";
import { dayAfter, today } from "#calendar/times.ts";
import { listEvents } from "#calendar/events.ts";
import { readSettings } from "#settings.ts";
import { pause } from "#thread/chat.ts";
import { chatsSinceLook, latestMessages, seenChats } from "./chats.ts";
import { inLatestThread, lastLook, toldBefore } from "./looks.ts";
import { lookRequest } from "./request.ts";
import { dueNow, inTheDay, nextSetTime, type Reason } from "./times.ts";

const grouped = Duration.toMillis("10 minutes");
const whileRunning = Duration.toMillis("1 minute");

const readEvents = (threadId: string, now: number, zone: string) => {
  const from = today(now, zone);

  return listEvents(threadId, { from, to: dayAfter(from) }).pipe(
    Effect.map(({ events }) => events),
    Effect.catchTag("CantSchedule", () => Effect.succeed([])),
  );
};

const startOf = ({ trigger }: Automation) => (trigger.kind === "time" ? trigger.start : undefined);

export const lookIfDue = Effect.fn("looks.lookIfDue")(function* (
  all: ReadonlyArray<Automation>,
  zone: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const looks = all.find(({ trigger }) => trigger.kind === "looks");
  const { "schedule.unasked": wanted } = yield* readSettings();

  if (looks === undefined || looks.enabledAt === null || !wanted) {
    return {};
  }
  const last = yield* lastLook();
  const since = Math.max(last.at, looks.enabledAt);
  const arrivals = yield* waitingArrivals();
  const chats = yield* chatsSinceLook();
  const events = yield* readEvents(looks.threadId, now, zone);
  const own = all.flatMap((automation) => {
    const start = startOf(automation);

    return start === undefined ||
      !isForLooks(automation) ||
      automation.enabledAt === null ||
      automation.lastDue !== null
      ? []
      : [{ ...automation, start }];
  });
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
    ...own.map(({ start, instructions }) => ({
      at: start > since ? inTheDay(start, zone) : nextSetTime(since, zone),
      ...(instructions === null ? {} : { why: `You set this time to look again: ${instructions}` }),
    })),
  ];
  const due = dueNow(reasons, now, zone);
  const next = nextSetTime(now, zone);

  if (due === undefined) {
    return { next: Math.min(next, ...reasons.map(({ at }) => at)) };
  }
  if (looks.running) {
    return { next: now + whileRunning };
  }
  const { atSetTime, why } = due;
  const home = yield* inLatestThread(looks);
  const { told, first } = yield* toldBefore();
  const taken = own.filter(({ start, message }) => start <= now && (atSetTime || message === null));
  const { runId, threadId } = yield* startRun(home.id, due.at, now, {
    text: lookRequest({
      id: home.id,
      now,
      zone,
      instructions: home.instructions ?? "",
      why,
      atSetTime,
      next,
      held: own
        .filter(({ start }) => !atSetTime || start <= now)
        .flatMap(({ message, createdAt }) =>
          message === null ? [] : [{ heldAt: createdAt, text: message }],
        ),
      events,
      first,
    }),
    recent: yield* latestMessages(home.threadId),
    arrivals: {
      told,
      new: arrivals.map(({ externalId, source, account, sender, arrivedAt, title, text }) => ({
        id: externalId,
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

  for (const { id, start } of taken) {
    yield* sql`insert into automation_runs ${sql.insert({
      id: randomUUID(),
      automation_id: id,
      due_at: start,
      cause: `look:${runId}`,
      created_at: now,
    })}`;
  }

  return { started: threadId, next };
});
