import { Clock, DateTime, Duration, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { forArrivals, setUpForArrivals } from "#automations/arrivals.ts";
import { changed, ownersZone } from "#automations/automations.ts";
import { copiedCalendars } from "#calendar/copies.ts";
import { ask } from "#model/ask.ts";
import { CurrentThread } from "#model/model.ts";
import { Models } from "#model/models.ts";
import { readSettings } from "#settings.ts";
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
const inTheDay = Duration.minutes(15);
const atNight = Duration.hours(1);

const sortNext = Effect.fn("arrivals.sort")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const arrivals = yield* unsortedArrivals(atOnce);
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (arrivals.length === 0 || Option.isNone(model)) {
    return false;
  }
  const { small, layer } = model.value;
  const sorting = ask(
    "sorting",
    sortersInstructions,
    sortersMessage(arrivals, yield* Clock.currentTimeMillis, yield* ownersZone),
    Sorting,
  );
  const { sorted } = yield* sorting.pipe(
    Effect.provide(small),
    Effect.catch((error) =>
      Effect.logWarning(`The small model couldn't sort what's new: ${error._tag}`).pipe(
        Effect.andThen(Effect.provide(sorting, layer)),
      ),
    ),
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

  if (!wanted || (yield* forArrivals)?.enabledAt === null) {
    return yield* forgetEverything();
  }
  yield* forgetOldArrivals();
  yield* giveUpSorting();

  if (Option.isNone(model)) {
    return;
  }
  const accounts = yield* checkEmail();

  if (accounts > 0 || (yield* copiedCalendars()).length > 0) {
    yield* setUpForArrivals();
  }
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
