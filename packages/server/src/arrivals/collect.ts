import { Clock, DateTime, Duration, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { changed } from "#automations/automations.ts";
import { latestMessages } from "#looks/chats.ts";
import { setUpLooks, theOwnersLook } from "#looks/looks.ts";
import { ask, askSmall } from "#model/ask.ts";
import { CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { ownersZone, readSettings } from "#settings.ts";
import {
  forgetEverything,
  forgetOldArrivals,
  giveUpSorting,
  setSorted,
  unsortedArrivals,
} from "./arrivals.ts";
import { checkEmail } from "./email.ts";
import { Sorting, sortersInstructions, sortersMessage } from "./sorting.ts";

const atOnce = 20;
const inTheMiddle = Duration.toMillis("1 day");
const inTheDay = Duration.minutes(15);
const atNight = Duration.hours(1);

const sortNext = Effect.fn("arrivals.sort")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const arrivals = yield* unsortedArrivals(atOnce);
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (arrivals.length === 0 || Option.isNone(model)) {
    return false;
  }
  const now = yield* Clock.currentTimeMillis;
  const look = yield* theOwnersLook;
  const recent = look === undefined ? [] : yield* latestMessages(look);
  const sorting = ask(
    "sorting",
    sortersInstructions,
    sortersMessage(
      arrivals,
      recent.filter(({ at }) => at > now - inTheMiddle),
      now,
      yield* ownersZone,
    ),
    Sorting,
  );
  const { sorted } = yield* askSmall(model.value, sorting).pipe(
    Effect.provideService(CurrentThread, "arrivals"),
  );

  yield* sql.withTransaction(
    Effect.forEach(
      arrivals,
      ({ id }, index) => setSorted(id, sorted.find((each) => each.id === index + 1)?.as ?? "later"),
      { discard: true },
    ),
  );
  yield* Effect.annotateCurrentSpan({
    "arrivals.sorted": arrivals.length,
    "arrivals.noise": sorted.filter(({ as }) => as === "noise").length,
  });

  return true;
});

export const collectOnce = Effect.fn("arrivals.collect")(function* () {
  const { "schedule.unasked": wanted } = yield* readSettings();
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (wanted && Option.isSome(model)) {
    yield* setUpLooks();
  }
  if (!wanted || (yield* theOwnersLook)?.enabledAt === null) {
    return yield* forgetEverything();
  }
  yield* forgetOldArrivals();
  yield* giveUpSorting();

  if (Option.isNone(model)) {
    return;
  }
  yield* checkEmail();
  let sorted = false;

  while (yield* sortNext()) {
    sorted = true;
  }
  if (sorted) {
    yield* changed;
  }
});

export const nextCheck = (now: number, zone: string) => {
  const { hour } = DateTime.toParts(DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(now), zone));

  return hour >= 7 && hour < 23 ? inTheDay : atNight;
};

export const CollectArrivals = Layer.effectDiscard(
  collectOnce().pipe(
    Effect.catchCause((cause) => Effect.logWarning("Couldn't collect what's new", cause)),
    Effect.andThen(Effect.all([Clock.currentTimeMillis, ownersZone])),
    Effect.flatMap(([now, zone]) => Effect.sleep(nextCheck(now, zone))),
    Effect.forever,
    Effect.forkScoped,
  ),
);
