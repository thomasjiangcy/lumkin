import { Clock, Data, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { cardFromRun } from "#automations/messages.ts";
import { startOfDay, dayAfter, isTime } from "#calendar/times.ts";
import { hold, openHeld, outdate, sharesWith } from "#held/actions.ts";
import { placeFor } from "#notifications/place.ts";
import { ownersZone } from "#settings.ts";
import { privateLookIn } from "./looks.ts";
import { canUse, recordOf } from "./records.ts";
import { isSame, type Source, sourceNow } from "./sources.ts";

export class CannotShow extends Data.TaggedError("CannotShow")<{ readonly why: string }> {}

const refused = (why: string) => new CannotShow({ why });

interface Given {
  readonly words?: string;
  readonly why: string;
  readonly from: ReadonlyArray<Pick<Source, "kind" | "id">>;
  readonly lastDay?: string;
}

const endOf = Effect.fnUntraced(function* (day: string | undefined) {
  if (day === undefined) {
    return null;
  }
  const zone = yield* ownersZone;

  if (!isTime(day, zone)) {
    return yield* refused(`There's no such day as ${day}.`);
  }
  const until = startOfDay(dayAfter(day), zone);

  return until > (yield* Clock.currentTimeMillis)
    ? until
    : yield* refused(`${day} has passed, so the group has no use for it.`);
});

export const showCard = Effect.fn("sharing.showCard")(function* (
  runThreadId: string,
  callId: string,
  { words, why, from: given, lastDay }: Given,
) {
  const sql = yield* SqlClient.SqlClient;
  const look = yield* privateLookIn(runThreadId);

  if (Option.isNone(look)) {
    return yield* refused("This works only while you take a private look for a group.");
  }
  const { home, group, groupName } = look.value;
  const until = yield* endOf(lastDay);
  const from = yield* Effect.forEach(given, (source) =>
    Effect.flatMap(sourceNow(source), (found) =>
      found === undefined
        ? refused(`There's no ${source.kind} ${source.id}. Give the id you found it with.`)
        : Effect.succeed(found),
    ),
  );

  const usable = yield* Effect.forEach(from, (source) => canUse(group, source));

  if (!usable.includes(false)) {
    return yield* refused("You can already use that in the group, so there's nothing to ask.");
  }
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const about = (yield* sharesWith(group)).filter(({ action }) =>
        action.from.some((one) => from.some((other) => isSame(one, other))),
      );
      const isOld = ({ action }: (typeof about)[number]) =>
        action.from.some((one) =>
          from.some((other) => isSame(one, other) && one.version !== other.version),
        );
      const waiting = about.filter(
        ({ state }) => state === "waiting" || state === "asked" || state === "failed",
      );

      if (about.some(({ state }) => state === "dropped")) {
        return yield* refused("The owner said no to sharing that with this group. Leave it.");
      }
      if (waiting.some((card) => !isOld(card))) {
        return yield* refused("A card about that is already waiting for the owner's answer.");
      }
      yield* Effect.forEach(waiting, ({ id }) => outdate(id), { discard: true });

      const record = yield* recordOf(home, from);
      const shown = record?.kind === "note" ? record.text : words;

      if (shown === undefined) {
        return yield* refused("Write the words to share. Only a card about one note needs none.");
      }

      const id = yield* hold(
        { threadId: yield* placeFor(home), callId },
        {
          kind: "share",
          group: { threadId: group, name: groupName },
          words: shown,
          why,
          from,
          record,
          until,
        },
      );

      yield* cardFromRun(runThreadId, callId, shown, { id, group: groupName, why });

      return id;
    }),
  );
});

export const changeWords = Effect.fn("sharing.changeWords")(function* (
  threadId: string,
  callId: string,
  card: string,
  words: string,
) {
  const held = (yield* openHeld()).find(({ id }) => id === card);

  if (held === undefined || held.threadId !== threadId || held.action.kind !== "share") {
    return yield* refused(
      "There's no card with that id waiting in this thread that asks to share something.",
    );
  }

  const { record } = held.action;

  return yield* hold(
    { threadId, callId },
    { ...held.action, words, record: record?.kind === "note" ? null : record },
    card,
  );
});
