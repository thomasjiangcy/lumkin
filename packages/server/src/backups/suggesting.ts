import { Duration, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { sharedSetting } from "#control/settings.ts";
import { offeredThisWeek } from "#offers/habit.ts";
import { recordOffers } from "#offers/made.ts";
import { privateThread } from "#notifications/place.ts";
import { ownerId } from "#people.ts";
import { readSettings } from "#settings.ts";
import { sayByItself } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";

const longEnough = Duration.toMillis(Duration.weeks(6));
const lately = Duration.toMillis(Duration.weeks(1));

const hasUsedItForLong = Effect.fnUntraced(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  const owner = yield* ownerId();
  const [found] = yield* sql<{ readonly first: number | null; readonly last: number | null }>`
    select min(sent_at) as first, max(sent_at) as last from message_text where author_id = ${owner}
  `;

  return (
    found !== undefined &&
    found.first !== null &&
    found.last !== null &&
    found.first <= now - longEnough &&
    found.last > now - lately
  );
});

export const neverSetUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const asked = yield* sql`select 1 from asks where kind = 'backups' limit 1`;

  return asked.length === 0 && Option.isNone(yield* sharedSetting("backup.told"));
});

const neverOffered = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return (yield* sql`select 1 from offers where offer = 'backups' limit 1`).length === 0;
});

export const suggestBackups = Effect.fn("backups.suggest")(function* (now: number) {
  const { "schedule.unasked": wanted } = yield* readSettings();

  if (
    !wanted ||
    !(yield* neverSetUp) ||
    !(yield* neverOffered) ||
    !(yield* hasUsedItForLong(now)) ||
    (yield* offeredThisWeek)
  ) {
    return;
  }
  const words = yield* ownersWords;

  yield* recordOffers(yield* privateThread(), [
    { offer: "backups", about: "everything they've told you" },
  ]);
  yield* sayByItself([words.backupsSuggest, words.backupsSuggestAsk].join("\n\n"));
});
