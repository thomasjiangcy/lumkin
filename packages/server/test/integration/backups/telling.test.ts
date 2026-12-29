import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { Backups } from "#backups/backups.ts";
import { tellAboutBackups } from "#backups/telling.ts";
import { setShared } from "#control/settings.ts";
import { dataDirectory } from "#data-directory.ts";
import { updateSetting } from "#settings.ts";
import { startBreakableObjectStore } from "../files/object-store.ts";
import { zoneWhere } from "../home.ts";
import { ServedLumkin } from "../one-person.ts";
import { turnOn } from "./restoring.ts";

const longAgo = 0;

const said = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ readonly text: string }>`select text from own_messages order by seq`;

  yield* sql`delete from own_messages`;

  return found.map(({ text }) => text.replaceAll(/\d\d:\d\d/g, "14:35"));
});

const safeUpTo = Effect.fnUntraced(function* (ago: Duration.Duration) {
  const file = join(realpathSync(yield* dataDirectory), "bucket-backup/progress.json");
  const now = yield* Clock.currentTimeMillis;

  writeFileSync(
    file,
    JSON.stringify({
      ...JSON.parse(readFileSync(file, "utf8")),
      safeUpTo: now - Duration.toMillis(ago),
    }),
  );
});

const inTheZoneWhere = (hour: number) =>
  Effect.flatMap(zoneWhere(hour), (zone) => updateSetting("locale.time_zone", zone));

it.live(
  "tells whoever runs it when the first backup is done, when they fall behind, and when they catch up",
  () =>
    Effect.gen(function* () {
      const { bucket, address, breaks } = yield* startBreakableObjectStore;
      const { backUp } = yield* Backups;

      yield* inTheZoneWhere(12);
      yield* tellAboutBackups(longAgo);
      yield* turnOn({ ...bucket, url: `${address}/family` });
      yield* tellAboutBackups(longAgo);
      expect(yield* said).toEqual([]);

      yield* backUp;
      yield* tellAboutBackups(longAgo);
      yield* tellAboutBackups(longAgo);
      expect(yield* said).toEqual([
        "Backups are on, and the first one is done. Everything up to 14:35 is safe.\n\nFrom now on I'll only mention them if something's wrong.",
      ]);

      yield* safeUpTo(Duration.minutes(14));
      yield* tellAboutBackups(longAgo);
      yield* safeUpTo(Duration.minutes(16));
      yield* tellAboutBackups(yield* Clock.currentTimeMillis);
      expect(yield* said).toEqual([]);

      breaks.when = () => true;
      yield* Effect.flip(backUp);
      yield* tellAboutBackups(longAgo);
      yield* tellAboutBackups(longAgo);
      expect(yield* said).toEqual([
        "Your backups have fallen behind. The bucket isn't answering.\n\nEverything up to 14:35 is safe, but nothing after that yet.\n\nI'll keep trying, and tell you when they've caught up.",
      ]);

      breaks.when = () => false;
      yield* backUp;
      yield* tellAboutBackups(longAgo);
      yield* tellAboutBackups(longAgo);
      expect(yield* said).toEqual(["Your backups have caught up. Everything up to 14:35 is safe."]);
    }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);

it.live("waits for the morning, and says so after a restore", () =>
  Effect.gen(function* () {
    const { bucket } = yield* startBreakableObjectStore;
    const { backUp } = yield* Backups;

    yield* turnOn(bucket);
    yield* backUp;
    yield* setShared("backup.restored", yield* Clock.currentTimeMillis);
    yield* inTheZoneWhere(3);
    yield* tellAboutBackups(longAgo);
    expect(yield* said).toEqual([]);

    yield* inTheZoneWhere(12);
    yield* tellAboutBackups(longAgo);
    yield* tellAboutBackups(longAgo);
    expect(yield* said).toEqual([
      "I'm back. Everything up to 14:35 is here.\n\nIf you told me anything after that, tell me again. Backups are on here too.",
    ]);
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);
