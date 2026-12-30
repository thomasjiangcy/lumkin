import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { tellAboutBackups } from "#backups/telling.ts";
import { recordOffers } from "#offers/made.ts";
import { ownerId } from "#people.ts";
import { updateSetting } from "#settings.ts";
import { mainThread } from "#thread/threads.ts";
import { ServedLumkin } from "../one-person.ts";
import { inTheZoneWhere, said } from "../own-messages.ts";

const wrote = Effect.fnUntraced(function* (ago: Duration.Duration) {
  const sql = yield* SqlClient.SqlClient;
  const id = randomUUID();
  const thread = yield* mainThread();
  const [last] = yield* sql<{ readonly seq: number }>`select max(seq) as seq from events`;
  const at = (yield* Clock.currentTimeMillis) - Duration.toMillis(ago);

  yield* sql`insert into events ${sql.insert({
    id,
    seq: (last?.seq ?? 0) + 1,
    thread_id: thread,
    type: "input",
    data: "{}",
    created_at: at,
  })}`;
  yield* sql`insert into message_text ${sql.insert({
    event_id: id,
    seq: (last?.seq ?? 0) + 1,
    thread_id: thread,
    author_id: yield* ownerId(),
    sent_at: at,
    text: "Hi.",
  })}`;
});

const suggestion =
  "You've been using me for a while now, and none of it is backed up. Everything you've told me is only on this server.\n\nShall we set that up? If the server broke, you'd lose at most the last 15 minutes. You'd need a storage bucket, and I'll show you where to put it.";

it.live("suggests backups once, to someone who has used it for six weeks and still does", () =>
  Effect.gen(function* () {
    yield* inTheZoneWhere(12);
    yield* wrote(Duration.weeks(5));
    yield* tellAboutBackups(0);
    yield* wrote(Duration.weeks(7));
    yield* tellAboutBackups(0);
    expect(yield* said).toEqual([]);

    yield* wrote(Duration.days(1));
    yield* updateSetting("schedule.unasked", false);
    yield* tellAboutBackups(0);
    expect(yield* said).toEqual([]);

    yield* updateSetting("schedule.unasked", true);
    yield* tellAboutBackups(0);
    yield* tellAboutBackups(0);
    expect(yield* said).toEqual([suggestion]);
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);

it.live("leaves it when backups have come up before", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* inTheZoneWhere(12);
    yield* wrote(Duration.weeks(7));
    yield* wrote(Duration.days(1));
    yield* recordOffers(yield* mainThread(), [{ offer: "backups", about: "the only photo" }]);
    yield* tellAboutBackups(0);
    yield* sql`delete from offers`;
    yield* sql`insert into asks ${sql.insert({
      id: randomUUID(),
      thread_id: yield* mainThread(),
      tool_call_id: "call",
      kind: "backups",
      answer: "declined",
      created_at: 0,
    })}`;
    yield* tellAboutBackups(0);
    expect(yield* said).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);
