import { Clock, Data, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { ownerId } from "#people.ts";
import { offeredSince } from "./made.ts";

const recently = Duration.toMillis("30 days");
const apart = Duration.toMillis("7 days");
const fewest = 3;

export class CantOffer extends Data.TaggedError("CantOffer")<{ readonly why: string }> {}

export const offeredThisWeek = Effect.gen(function* () {
  return yield* offeredSince((yield* Clock.currentTimeMillis) - apart);
});

export const checkHabit = Effect.fn("offers.checkHabit")(function* (
  messages: ReadonlyArray<number>,
) {
  const sql = yield* SqlClient.SqlClient;

  if (yield* offeredThisWeek) {
    return yield* new CantOffer({
      why: "Not held. You've offered them something in the last 7 days, and once a week is the most.",
    });
  }
  const found = yield* sql`
    select 1 from message_text
    where ${sql.in("seq", messages)} and author_id = ${yield* ownerId()}
      and sent_at > ${(yield* Clock.currentTimeMillis) - recently}
      and not exists (select 1 from automation_runs where thread_id = message_text.thread_id)
      and not exists (select 1 from nook_builds where thread_id = message_text.thread_id)
  `;

  if (found.length < fewest) {
    return yield* new CantOffer({
      why: `Not held. An offer needs the ids of at least ${fewest} messages the owner sent in the last 30 days, and ${found.length} of these are. If there aren't enough, it isn't a habit yet, so leave it.`,
    });
  }
});
