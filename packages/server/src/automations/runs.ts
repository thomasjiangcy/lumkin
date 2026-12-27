import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Layer, Option, Queue, Schedule, Schema, Stream } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { giveTo, lookAt, waitingArrivals } from "#arrivals/looks.ts";
import { linesIn } from "#thread/chat.ts";
import { ownerId, ownerName } from "#people.ts";
import { readHistory, threadChanged } from "#thread/events.ts";
import { addInput } from "#thread/queue.ts";
import { readSettings } from "#settings.ts";
import { startThread } from "#thread/threads.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { UpcomingEvent } from "@lumkin/api/events.ts";
import type { Starting } from "#calendar/events.ts";
import { inLatestThread, introduction, lastLook, toldBefore } from "./arrivals.ts";
import {
  type Automation,
  causeOf,
  dueIn,
  eventsDue,
  keptAutomations,
  ownersZone,
} from "./automations.ts";

const encodeEvent = Schema.encodeSync(Schema.fromJsonString(UpcomingEvent));
const mostRecent = 30;
const whileRunning = Duration.minutes(1);
const wakes = new Set(["automations-changed", "calendar-changed", "settings-changed"]);

const recentIn = Effect.fnUntraced(function* (threadId: string, automationId: string) {
  const events = yield* readHistory(threadId);
  const lastSent = events.findLast(
    ({ type, data }) => type === "sent" && data.automationId === automationId,
  );
  const lines = linesIn(events, (yield* ownerName()) ?? "The owner").filter(
    ({ text }) => text !== "",
  );
  const earlier = lines.slice(0, -mostRecent).filter(({ id }) => id === lastSent?.seq);

  return [...earlier, ...lines.slice(-mostRecent)].map(({ at, from, forwarded_from, text }) => ({
    at,
    from,
    ...(forwarded_from === undefined ? {} : { forwardedFrom: forwarded_from }),
    text,
  }));
});

type Arrivals = Effect.Success<ReturnType<typeof waitingArrivals>>;

const startRun = Effect.fnUntraced(function* (
  { id, threadId: home, instructions }: Pick<Automation, "id" | "threadId" | "instructions">,
  dueAt: number,
  now: number,
  arrivals: Arrivals = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const runId = randomUUID();
  const threadId = yield* startThread();
  const recent = yield* recentIn(home, id);
  const { told, first } = arrivals.length === 0 ? { told: [], first: false } : yield* toldBefore();
  const why = arrivals.length === 0 ? "It's time" : "Something new came in";
  const said = [
    `${why} for automation ${id}. Its instructions:`,
    instructions ?? "",
    ...(first ? [introduction] : []),
  ];

  yield* sql`insert into automation_runs ${sql.insert({
    id: runId,
    automation_id: id,
    thread_id: threadId,
    due_at: dueAt,
    created_at: now,
  })}`;
  yield* addInput({
    threadId,
    data: {
      authorId: yield* ownerId(),
      automationId: id,
      content: [
        {
          type: "text",
          text: said.join("\n\n"),
        },
      ],
      ...(recent.length === 0 ? {} : { recent }),
      ...(arrivals.length === 0
        ? {}
        : {
            arrivals: {
              told,
              new: arrivals.map(
                ({ externalId, source, account, sender, arrivedAt, title, text }) => ({
                  id: externalId,
                  source,
                  account,
                  from: sender,
                  at: arrivedAt,
                  title,
                  text,
                }),
              ),
            },
          }),
    },
  });

  if (arrivals.length > 0) {
    yield* giveTo(runId, arrivals);
  }

  return threadId;
});

const sendReminder = Effect.fnUntraced(function* (
  { id, message }: Pick<Automation, "id" | "message">,
  dueAt: number,
  now: number,
  starting?: Starting,
) {
  const sql = yield* SqlClient.SqlClient;
  const insert = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () =>
      sql`insert into automation_runs ${sql.insert({
        id: randomUUID(),
        automation_id: id,
        due_at: dueAt,
        cause: starting === undefined ? "" : causeOf(starting.event),
        created_at: now,
      })} on conflict do nothing returning id`,
  });
  const run = yield* insert(undefined);

  if (Option.isNone(run)) {
    return false;
  }
  yield* sql`insert into automation_messages ${sql.insert({
    run_id: run.value.id,
    tool_call_id: "",
    text: message ?? "",
    about:
      starting === undefined
        ? null
        : encodeEvent({
            title: starting.event.title,
            place: starting.event.place,
            from: starting.from,
            to: starting.to,
            allDay: starting.event.timeZone === null,
          }),
    created_at: now,
  })}`;

  return true;
});

const look = Effect.fnUntraced(function* (automation: Automation, zone: string, now: number) {
  const { "schedule.unasked": wanted } = yield* readSettings();

  if (automation.trigger.kind !== "arrivals" || automation.enabledAt === null || !wanted) {
    return {};
  }
  const arrivals = yield* waitingArrivals();
  const at = lookAt(arrivals, yield* lastLook(), zone);

  if (at === undefined || at > now) {
    return { next: at };
  }
  if (automation.running) {
    return { next: now + Duration.toMillis(whileRunning) };
  }

  return { started: yield* startRun(yield* inLatestThread(automation), at, now, arrivals) };
});

export const runDue = Effect.fn("automations.runDue")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const now = yield* Clock.currentTimeMillis;

  const { threads, sent, later } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const zone = yield* ownersZone;
      const threads: Array<string> = [];
      const later: Array<number> = [];
      let sent = false;

      for (const automation of yield* keptAutomations()) {
        const { due, next } = dueIn(automation, zone, now);
        const events = yield* eventsDue(automation, zone, now);
        const looked = yield* look(automation, zone, now);

        if (looked.started !== undefined) {
          threads.push(looked.started);
        }

        if (due !== undefined && !automation.running) {
          if (automation.message === null) {
            threads.push(yield* startRun(automation, due, now));
          } else {
            sent = (yield* sendReminder(automation, due, now)) || sent;
          }
        }
        for (const starting of events.due) {
          sent = (yield* sendReminder(automation, starting.dueAt, now, starting)) || sent;
        }
        later.push(
          ...[next, events.next?.dueAt, looked.next].filter(
            (time): time is number => time !== undefined,
          ),
        );
      }

      return { threads, sent, later };
    }),
  );

  if (sent || threads.length > 0) {
    yield* wake;
    yield* Effect.forEach(threads, threadChanged, { discard: true });
  }

  return later.length === 0 ? Option.none<number>() : Option.some(Math.min(...later));
});

const longestSleep = Duration.days(1);

const timer = Effect.gen(function* () {
  const updates = yield* (yield* Updates).listen("automations");
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => wakes.has(type)),
    Stream.runForEach(() => Queue.offer(changes, undefined)),
    Effect.forkScoped,
  );

  while (true) {
    const upcoming = yield* runDue();
    const now = yield* Clock.currentTimeMillis;
    const due = Option.match(upcoming, {
      onNone: () => Effect.sleep(longestSleep),
      onSome: (dueAt) => Effect.sleep(Duration.min(Duration.millis(dueAt - now), longestSleep)),
    });

    yield* Effect.raceFirst(due, Queue.take(changes));
  }
}).pipe(Effect.scoped);

export const RunAutomations = Layer.effectDiscard(
  timer.pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not run automations", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(30))),
    Effect.forkScoped,
  ),
);
