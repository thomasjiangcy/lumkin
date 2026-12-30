import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Layer, Option, Queue, Schedule, Schema, Stream } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { linesIn } from "#thread/chat.ts";
import { ownerName } from "#people.ts";
import { readHistory, threadChanged } from "#thread/events.ts";
import { lookIfDue } from "#looks/start.ts";
import { lookPrivatelyIfDue } from "#sharing/looks.ts";
import { placeFor } from "#notifications/place.ts";
import { withoutRefused } from "#thread/refused.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { UpcomingEvent } from "@lumkin/api/events.ts";
import type { Starting } from "#calendar/events.ts";
import { ownersZone } from "#settings.ts";
import {
  type Automation,
  causeOf,
  dueIn,
  eventsDue,
  isForLooks,
  keptAutomations,
} from "./automations.ts";
import { startRun } from "./start.ts";

const encodeEvent = Schema.encodeSync(Schema.fromJsonString(UpcomingEvent));
const mostRecent = 30;
const settles = Duration.seconds(5);
const wakes = new Set(["automations-changed", "calendar-changed", "settings-changed"]);

const recentFor = Effect.fnUntraced(function* ({
  id,
  threadId,
}: Pick<Automation, "id" | "threadId">) {
  const name = (yield* ownerName()) ?? "The owner";
  const places = new Set([threadId, yield* placeFor(threadId)]);
  const events = (yield* Effect.forEach(places, (place) => readHistory(place)))
    .flatMap(withoutRefused)
    .toSorted((a, b) => a.seq - b.seq);
  const lastSent = events.findLast(({ type, data }) => type === "sent" && data.automationId === id);
  const lines = linesIn(events, name).filter(({ text }) => text !== "");
  const earlier = lines.slice(0, -mostRecent).filter((line) => line.id === lastSent?.seq);

  return [...earlier, ...lines.slice(-mostRecent)];
});

const sendReminder = Effect.fnUntraced(function* (
  { id, threadId, message }: Pick<Automation, "id" | "threadId" | "message">,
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
    thread_id: yield* placeFor(threadId),
    created_at: now,
  })}`;

  return true;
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

      const all = yield* keptAutomations();

      for (const look of yield* lookIfDue(all, zone, now)) {
        threads.push(...(look.started === undefined ? [] : [look.started]));
        later.push(...look.later);
      }

      threads.push(...(yield* lookPrivatelyIfDue(all, zone, now)));

      for (const automation of all.filter((each) => !isForLooks(each))) {
        const { due, next } = dueIn(automation, zone, now);
        const events = yield* eventsDue(automation, zone, now);

        if (due !== undefined && !automation.running) {
          if (automation.message === null) {
            const { threadId } = yield* startRun(automation.id, due, now, {
              text: `It's time for automation ${automation.id}. Its instructions:\n\n${automation.instructions}`,
              recent: yield* recentFor(automation),
              askedBy: automation.askedBy,
            });

            threads.push(threadId);
          } else {
            sent = (yield* sendReminder(automation, due, now)) || sent;
          }
        }
        for (const starting of events.due) {
          sent = (yield* sendReminder(automation, starting.dueAt, now, starting)) || sent;
        }
        later.push(
          ...[next, events.next?.dueAt].filter((time): time is number => time !== undefined),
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
  const { listen } = yield* Updates;
  const updates = yield* listen("automations");
  const threadsChanged = yield* listen("automations");
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => wakes.has(type)),
    Stream.merge(
      threadsChanged.pipe(
        Stream.filter(({ type }) => type === "thread-changed"),
        Stream.debounce(settles),
      ),
    ),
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
