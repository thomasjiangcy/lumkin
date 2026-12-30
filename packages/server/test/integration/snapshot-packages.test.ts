import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema, Stream } from "effect";

import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { lumkinBase, lumkinWorkspace } from "#snapshots/image.ts";
import { PackageName, SnapshotPackages } from "#snapshots/packages.ts";
import { TestServer } from "./machine-server.ts";

const snapshot = lumkinWorkspace.id;

const WithPackages = Layer.provideMerge(SnapshotPackages.layer, TestServer);

it.live("keeps which packages were added to a snapshot, by whom, and who took them out", () =>
  Effect.gen(function* () {
    const control = yield* Control;
    const memberId = yield* operatorId;
    const { all, change, extrasOf } = yield* SnapshotPackages;

    yield* change({ snapshot, add: ["tesseract-ocr", "g++"], remove: [], memberId });
    yield* change({ snapshot, add: ["g++"], remove: [], memberId });
    yield* change({ snapshot: lumkinBase.id, add: ["ffmpeg"], remove: [], memberId });
    expect(yield* extrasOf(snapshot).now).toEqual(["g++", "tesseract-ocr"]);

    yield* change({ snapshot, add: [], remove: ["g++", "never-added"], memberId });
    expect(yield* all).toMatchObject([
      { snapshot: lumkinBase.id, manager: "apt", name: "ffmpeg", memberId },
      { snapshot, manager: "apt", name: "tesseract-ocr", memberId },
    ]);
    expect(
      yield* control`select name, removed_by as "by" from snapshot_packages where removed_at is not null`,
    ).toEqual([{ name: "g++", by: memberId }]);

    yield* change({ snapshot, add: ["g++"], remove: [], memberId });
    const again = yield* Layer.build(Layer.fresh(SnapshotPackages.layer));

    expect(
      yield* Effect.provide(SnapshotPackages, again).pipe(
        Effect.flatMap(({ extrasOf }) => extrasOf(snapshot).now),
      ),
    ).toEqual(["g++", "tesseract-ocr"]);
  }).pipe(Effect.scoped, Effect.provide(WithPackages)),
);

it.live("tells what builds a snapshot only when that one's packages change", () =>
  Effect.gen(function* () {
    const memberId = yield* operatorId;
    const { change, extrasOf } = yield* SnapshotPackages;
    const seen = yield* extrasOf(snapshot).changes.pipe(
      Stream.take(3),
      Stream.runCollect,
      Effect.forkScoped({ startImmediately: true }),
    );

    yield* change({ snapshot: lumkinBase.id, add: ["ffmpeg"], remove: [], memberId });
    yield* change({ snapshot, add: ["pandoc"], remove: [], memberId });
    yield* change({ snapshot, add: ["pandoc"], remove: [], memberId });
    yield* Effect.yieldNow;
    yield* change({ snapshot, add: ["jq"], remove: ["pandoc"], memberId });

    expect(yield* Fiber.join(seen)).toEqual([[], ["pandoc"], ["jq"]]);
  }).pipe(Effect.scoped, Effect.provide(WithPackages)),
);

it("only takes names a Debian package can have", () => {
  const isName = Schema.is(PackageName);

  for (const name of ["jq", "g++", "libreoffice-writer", "python3.13", "7zip"]) {
    expect(isName(name)).toBe(true);
  }
  for (const name of [
    "",
    "-y",
    "jq-",
    "JQ",
    "jq; reboot",
    "jq\nreboot",
    "$(id)",
    "a/b",
    "jq=1.7",
  ]) {
    expect(isName(name)).toBe(false);
  }
});
