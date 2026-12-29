import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect } from "effect";

import { tellAboutServer } from "#server-condition/telling.ts";
import { ServedLumkin } from "../one-person.ts";
import { inTheZoneWhere, said } from "../own-messages.ts";

const gigabytes = (free: number, total: number) => ({ free: free * 1e9, total: total * 1e9 });
const plenty = { disk: gigabytes(15, 20), memory: gigabytes(0.6, 1) };
const lowDisk = { ...plenty, disk: gigabytes(1.8, 20) };
const lowMemory = { ...plenty, memory: gigabytes(0.06, 1) };
const minutesAgo = (minutes: number) =>
  Effect.map(Clock.currentTimeMillis, (now) => now - Duration.toMillis(Duration.minutes(minutes)));

it.live("says once when room runs out, and again only after there was enough", () =>
  Effect.gen(function* () {
    yield* inTheZoneWhere(12);
    yield* tellAboutServer(plenty, null);
    expect(yield* said).toEqual([]);

    yield* tellAboutServer(lowDisk, null);
    yield* tellAboutServer(lowDisk, null);
    yield* tellAboutServer({ ...plenty, disk: gigabytes(2.1, 20) }, null);
    yield* tellAboutServer(lowDisk, null);
    expect(yield* said).toEqual([
      "This server is running out of room: 1.8 GB of 20 GB is left. Once it's full, I can't save anything new.\n\nShall I look at what's taking it up?",
    ]);

    yield* tellAboutServer(plenty, null);
    yield* tellAboutServer(lowDisk, null);
    expect(yield* said).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);

it.live("says when memory stays short, but not for a busy moment or at night", () =>
  Effect.gen(function* () {
    yield* inTheZoneWhere(3);
    yield* tellAboutServer(lowMemory, yield* minutesAgo(30));
    expect(yield* said).toEqual([]);

    yield* inTheZoneWhere(12);
    yield* tellAboutServer(lowMemory, yield* minutesAgo(9));
    expect(yield* said).toEqual([]);

    yield* tellAboutServer(lowMemory, yield* minutesAgo(11));
    yield* tellAboutServer(plenty, null);
    yield* tellAboutServer(lowMemory, yield* minutesAgo(11));
    expect(yield* said).toEqual([
      "This server has been short of memory for the last 10 minutes: 60 MB of 1 GB is free. I may get slow, or stop without warning.\n\nShall I look at what's using it?",
    ]);
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);
