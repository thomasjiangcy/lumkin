import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect } from "effect";

import { Backups } from "#backups/backups.ts";
import { tellAboutBackups } from "#backups/telling.ts";
import { setShared } from "#control/settings.ts";
import { dataDirectory } from "#data-directory.ts";
import { startBreakableObjectStore } from "../files/object-store.ts";
import { ServedLumkin } from "../one-person.ts";
import { inTheZoneWhere, said } from "../own-messages.ts";
import { turnOn } from "./restoring.ts";

const longAgo = 0;

const progress = Effect.fnUntraced(function* (
  changed: Readonly<Record<string, Duration.Duration>>,
) {
  const file = join(realpathSync(yield* dataDirectory), "bucket-backup/progress.json");
  const now = yield* Clock.currentTimeMillis;
  const times = Object.entries(changed).map(([name, ago]) => [name, now - Duration.toMillis(ago)]);

  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...Object.fromEntries(times) }),
  );
});

const safeUpTo = (ago: Duration.Duration) => progress({ safeUpTo: ago });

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

it.live("says so once when backups couldn't be checked for a week", () =>
  Effect.gen(function* () {
    const { bucket } = yield* startBreakableObjectStore;
    const { backUp } = yield* Backups;
    const uncheckedFor = (ago: Duration.Duration) =>
      Effect.andThen(
        progress({ checkedAt: ago }),
        Effect.andThen(tellAboutBackups(longAgo), tellAboutBackups(longAgo)),
      );

    yield* inTheZoneWhere(12);
    yield* turnOn(bucket);
    yield* backUp;
    yield* tellAboutBackups(longAgo);
    expect(yield* said).toHaveLength(1);

    yield* uncheckedFor(Duration.days(6));
    expect(yield* said).toEqual([]);
    yield* progress({ checkedAt: Duration.days(8) });
    yield* tellAboutBackups(yield* Clock.currentTimeMillis);
    expect(yield* said).toEqual([]);

    const unchecked = expect.stringMatching(
      /^Your backups are still being made, but I haven't been able to check them since /,
    );
    yield* uncheckedFor(Duration.days(8));
    expect(yield* said).toEqual([unchecked]);
    yield* uncheckedFor(Duration.minutes(1));
    expect(yield* said).toEqual([]);
    yield* uncheckedFor(Duration.days(8));
    expect(yield* said).toEqual([unchecked]);
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);
