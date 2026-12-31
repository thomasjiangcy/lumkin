import { randomUUID } from "node:crypto";

import {
  Cause,
  Clock,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Schedule,
  Schema,
  type Scope,
  Stream,
} from "effect";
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
import type { Starting } from "#calendar/events.ts";
import { ownersZone } from "#settings.ts";
import {
  type Automation,
  causeOf,
  dueIn,
  eventsDue,
  isForLooks,
  keptAutomations,
  pause,
} from "./automations.ts";
import { addToQueue } from "#thread/queue.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { escaped } from "#external/markdown.ts";
import { ownersWords } from "#words.ts";
import { dueScripts, makeScriptRunner, settleCutOff } from "./scripts.ts";
import { startRun } from "./start.ts";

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
  yield* addToQueue(yield* placeFor(threadId), {
    kind: "notice",
    data: {
      automationId: id,
      ...(starting === undefined
        ? {}
        : {
            event: {
              title: starting.event.title,
              place: starting.event.place,
              from: starting.from,
              to: starting.to,
              allDay: starting.event.timeZone === null,
            },
          }),
      content: message === null || message === "" ? [] : [{ type: "text", text: message }],
    },
  });

  return true;
});

interface Ran {
  readonly threads?: ReadonlyArray<string>;
  readonly sent?: boolean;
  readonly later?: ReadonlyArray<number | undefined>;
}

const stopLost = Effect.fnUntraced(function* (automation: Automation) {
  const { id, threadId, enabledAt, name, message } = automation;
  const words = yield* ownersWords;

  yield* pause({ id, enabledAt: null });
  yield* sayOnce(
    `lost:${id}:${enabledAt}`,
    yield* placeFor(threadId),
    escaped(words.scheduleLost({ name: name ?? message ?? "" })),
  );
});

const runIfDue = Effect.fnUntraced(function* (automation: Automation, zone: string, now: number) {
  if (automation.audience === "shared" && automation.blocked) {
    return {};
  }
  const { due, next, lost } = dueIn(automation, zone, now);

  if (lost) {
    yield* stopLost(automation);

    return {};
  }
  const events = yield* eventsDue(automation, zone, now);
  const threads: Array<string> = [];
  let sent = false;

  if (due !== undefined && !automation.running && automation.command === null) {
    if (automation.message === null) {
      const { threadId } = yield* startRun(automation.id, due, now, {
        text: `It's time for automation ${automation.id}. Its instructions:\n\n${automation.instructions}`,
        recent: yield* recentFor(automation),
        askedBy: automation.askedBy,
      });

      threads.push(threadId);
    } else {
      sent = yield* sendReminder(automation, due, now);
    }
  }
  for (const starting of events.due) {
    sent = (yield* sendReminder(automation, starting.dueAt, now, starting)) || sent;
  }

  return { threads, sent, later: [next, events.next?.dueAt] };
});

const triesAgain = Duration.toMillis("30 seconds");

export const runDue = Effect.fn("automations.runDue")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownersZone;
  const all = yield* keptAutomations();

  const onItsOwn = <E, R>(what: string, effect: Effect.Effect<Ran, E, R>) =>
    sql.withTransaction(effect).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) =>
          Effect.as(Effect.logWarning(`Could not run ${what}`, cause), {
            later: [now + triesAgain],
          }),
      ),
    );
  const ran: ReadonlyArray<Ran> = [
    yield* onItsOwn(
      "the looks",
      Effect.map(lookIfDue(all, zone, now), (looks) => ({
        threads: looks.flatMap(({ started }) => (started === undefined ? [] : [started])),
        later: looks.flatMap(({ later }) => later),
      })),
    ),
    yield* onItsOwn("the private looks", lookPrivatelyIfDue(all, zone, now)),
    ...(yield* Effect.forEach(
      all.filter((each) => !isForLooks(each)),
      (automation) => onItsOwn(`automation ${automation.id}`, runIfDue(automation, zone, now)),
    )),
  ];
  const threads = ran.flatMap(({ threads = [] }) => threads);
  const later = ran
    .flatMap(({ later = [] }) => later)
    .filter((time): time is number => time !== undefined);

  if (threads.length > 0 || ran.some(({ sent = false }) => sent)) {
    yield* wake;
    yield* Effect.forEach(threads, threadChanged, { discard: true });
  }

  return later.length === 0 ? Option.none<number>() : Option.some(Math.min(...later));
});

const longestSleep = Duration.days(1);

const timer = Effect.fnUntraced(function* (
  runScript: ReturnType<typeof makeScriptRunner>,
  scripts: Scope.Scope,
) {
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

    for (const script of yield* dueScripts()) {
      yield* Effect.forkIn(runScript(script), scripts);
    }
    const now = yield* Clock.currentTimeMillis;
    const due = Option.match(upcoming, {
      onNone: () => Effect.sleep(longestSleep),
      onSome: (dueAt) => Effect.sleep(Duration.min(Duration.millis(dueAt - now), longestSleep)),
    });

    yield* Effect.raceFirst(due, Queue.take(changes));
  }
}, Effect.scoped);

const again = Schedule.spaced(Duration.seconds(30));

export const RunAutomations = Layer.effectDiscard(
  Effect.gen(function* () {
    const scripts = yield* Effect.scope;

    yield* settleCutOff().pipe(
      Effect.tapCause((cause) => Effect.logWarning("Could not settle old scripts", cause)),
      Effect.retry(again),
      Effect.andThen(
        timer(makeScriptRunner(), scripts).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Could not run automations", cause)),
          Effect.repeat(again),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
