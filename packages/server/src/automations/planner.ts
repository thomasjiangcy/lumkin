import { Clock, Data, DateTime, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { ask } from "#model/ask.ts";
import { ownerName } from "#people.ts";
import { askedAgain } from "#prompt/asked-again.ts";
import { readSettings } from "#settings.ts";
import { linesIn } from "#thread/chat.ts";
import { readHistory } from "#thread/events.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { AlreadyDone, doneUpTo, setDone, workInQuietThreads } from "#thread/quiet.ts";
import { cancelOwn, createOwn, upcomingHere, updateOwn } from "./automations.ts";
import { described } from "./described.ts";
import {
  type Change,
  type Plan,
  Plan as Answer,
  plannersInstructions,
  plannersMessage,
  problemWith,
} from "./planning.ts";

const progress = "planned_threads";
const mostBefore = 30;
const mostNew = 60;

class Refused extends Data.TaggedError("Refused")<{ readonly problems: ReadonlyArray<string> }> {}

const make = Effect.fnUntraced(function* (
  threadId: string,
  { do: act, id, name, instructions, at }: Change,
) {
  switch (act) {
    case "add":
      yield* createOwn(threadId, {
        name: name?.trim() ?? "",
        instructions: instructions ?? "",
        at: at ?? "",
      });
      break;
    case "change":
      yield* updateOwn(threadId, id ?? "", {
        ...(name === null ? {} : { name: name.trim() }),
        ...(instructions === null ? {} : { instructions }),
        ...(at === null ? {} : { at }),
      });
      break;
    case "cancel":
      yield* cancelOwn(threadId, id ?? "");
      break;
  }
});

const readNew = Effect.fnUntraced(function* (threadId: string, from: number) {
  const lines = linesIn(yield* readHistory(threadId), (yield* ownerName()) ?? "The owner");
  const start = lines.findIndex((line) => line.threadId === threadId && line.id > from);
  const messages = start === -1 ? [] : lines.slice(start);

  return {
    before: lines.slice(0, start === -1 ? 0 : start).slice(-mostBefore),
    messages: messages.slice(-mostNew),
    upTo: messages.at(-1)?.id ?? from,
  };
});

export const planAhead = Effect.fn("automations.planAhead")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const from = yield* doneUpTo(progress, threadId);
  const { before, messages, upTo } = yield* readNew(threadId, from);
  const settings = yield* readSettings();
  const zone = settings["locale.time_zone"];

  if (!settings["schedule.unasked"] || Option.isNone(DateTime.zoneMakeNamed(zone))) {
    return yield* setDone(progress, threadId, upTo);
  }
  const message = plannersMessage({
    now: yield* Clock.currentTimeMillis,
    zone,
    chat: inGroup(yield* kindOf(threadId))
      ? "A group chat"
      : "A private chat between the owner and you",
    upcoming: yield* described(yield* upcomingHere(threadId), false),
    before,
    messages,
  });

  const save = Effect.fnUntraced(function* ({ changes }: Plan, evenSo: boolean) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const problems: Array<string> = [];

        if ((yield* doneUpTo(progress, threadId)) !== from) {
          return yield* new AlreadyDone();
        }

        for (const [index, change] of changes.entries()) {
          const problem =
            problemWith(change) ??
            (yield* make(threadId, change).pipe(
              Effect.as(undefined),
              Effect.catchTag("CantAutomate", ({ why }) => Effect.succeed(why)),
            ));

          if (problem !== undefined) {
            problems.push(`Change ${index + 1}: ${problem}`);
          }
        }

        if (problems.length > 0 && !evenSo) {
          return yield* new Refused({ problems });
        }
        yield* setDone(progress, threadId, upTo);

        return problems;
      }),
    );
  });

  const answer = (text: string) => ask("plan", plannersInstructions, text, Answer);
  const first = yield* answer(message);
  const { plan, dropped } = yield* save(first, false).pipe(
    Effect.map((dropped) => ({ plan: first, dropped })),
    Effect.catchTag("Refused", ({ problems }) =>
      Effect.gen(function* () {
        const second = yield* answer(askedAgain(message, first, problems));

        return { plan: second, dropped: yield* save(second, true) };
      }),
    ),
  );

  yield* Effect.annotateCurrentSpan({
    "plan.messages": messages.length,
    "plan.changes": plan.changes.length - dropped.length,
    "plan.dropped": dropped.length,
  });
});

export const planning = {
  name: "plan",
  does: "plan ahead",
  progress,
  work: planAhead,
  giveUp: (threadId: string) =>
    Effect.gen(function* () {
      const { upTo } = yield* readNew(threadId, yield* doneUpTo(progress, threadId));

      yield* setDone(progress, threadId, upTo);
    }),
} as const;

export const PlanAhead = workInQuietThreads(planning);
