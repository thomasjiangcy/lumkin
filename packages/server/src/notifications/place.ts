import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { readSettings } from "#settings.ts";
import { inGroup, isInApp, kindOf } from "#thread/kind.ts";
import { mainThread } from "#thread/threads.ts";
import { reachable } from "./reach.ts";

export const privateThread = Effect.fn("notifications.privateThread")(function* () {
  const { "notifications.place": wanted } = yield* readSettings();
  const chats = yield* reachable;
  const chosen = chats.find(({ place }) => place === wanted) ?? chats[0];

  return chosen === undefined ? yield* mainThread() : chosen.threadId;
});

const areInApp = Effect.fnUntraced(function* (...threadIds: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from threads where ${sql.in("id", threadIds)} and ${sql.literal(isInApp)}
  `;

  return found.length === new Set(threadIds).size;
});

export const placeFor = Effect.fn("notifications.placeFor")(function* (home: string) {
  if (inGroup(yield* kindOf(home))) {
    return home;
  }
  const place = yield* privateThread();

  return (yield* areInApp(home, place)) ? home : place;
});
