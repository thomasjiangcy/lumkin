import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";

import { Control } from "#control/control.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { allMachines, remove } from "#machines/machines.ts";
import { type Image, type ImageState, lumkinWorkspace } from "#snapshots/image.ts";
import { allImages, recordImages, RecordImages } from "#snapshots/images.ts";
import { passing, TestServer } from "./machine-server.ts";
import { machine } from "./online-machine.ts";

const folder = (state: ImageState, recipe = "recipe"): Image => ({
  snapshot: lumkinWorkspace.id,
  format: "folder",
  arch: "arm64",
  recipe,
  state,
});

const builtAt = (builtAt: number): ImageState => ({ type: "ready", builtAt, size: 1000 });

const failed: ImageState = { type: "failed", because: "No internet." };

const onServer = Effect.map(allImages(), (all) =>
  all.filter(({ machineId }) => machineId === null),
);

const rows = Effect.flatMap(
  Control,
  (control) =>
    control<{ readonly id: string; readonly removed: number }>`
      select id, removed_at is not null as removed from snapshot_images order by rowid
    `,
);

it.live("follows one image from its first try until a newer one takes its place", () =>
  Effect.gen(function* () {
    yield* recordImages(null, [folder({ type: "building" })]);
    const [first] = yield* onServer;

    yield* TestClock.adjust("1 second");
    yield* recordImages(null, [folder(failed)]);
    yield* TestClock.adjust("1 second");
    yield* recordImages(null, [folder(failed)]);
    expect(yield* onServer).toEqual([{ ...first, state: failed, changedAt: 1000 }]);

    yield* recordImages(null, [folder(builtAt(2000))]);
    expect(yield* onServer).toEqual([{ ...first, state: builtAt(2000), changedAt: 2000 }]);

    yield* recordImages(null, [folder(builtAt(2000)), folder({ type: "building" })]);
    const [, second] = yield* onServer;

    expect(yield* onServer).toMatchObject([{ id: first?.id }, { state: { type: "building" } }]);
    yield* recordImages(null, [folder(builtAt(3000))]);
    expect(yield* onServer).toMatchObject([{ id: second?.id, state: builtAt(3000) }]);
    expect(yield* rows).toEqual([
      { id: first?.id, removed: 1 },
      { id: second?.id, removed: 0 },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("keeps an image made from an older list apart from the newer one that failed", () =>
  Effect.gen(function* () {
    yield* recordImages(null, [folder(builtAt(1), "older"), folder(failed, "newer")]);

    expect(yield* onServer).toMatchObject([
      { name: "lumkin-workspace", recipe: "older", state: builtAt(1) },
      { name: "lumkin-workspace", recipe: "newer", state: failed },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("keeps each machine's images apart from the server's, until it's removed", () =>
  Effect.gen(function* () {
    yield* machine("attic");
    yield* machine("cellar");
    yield* recordImages(null, [folder(builtAt(1))]);
    const [attic, cellar] = yield* allMachines();

    yield* remove(attic?.id ?? "");
    yield* Effect.repeat(passing, { times: 10 });

    expect(new Set((yield* allImages()).map(({ machineId }) => machineId))).toEqual(
      new Set([cellar?.id, null]),
    );
    yield* recordImages(null, []);
    expect(yield* allImages()).toMatchObject([{ machineId: cellar?.id, name: "lumkin-base" }]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("saves what the server has as it changes, and forgets what a restored copy says", () =>
  Effect.gen(function* () {
    yield* recordImages(null, [folder(builtAt(1), "from another server")]);
    const images = yield* SubscriptionRef.make<ReadonlyArray<Image>>([]);
    const workspaces = Layer.succeed(Workspaces, {
      at: () => Effect.die("Nothing runs here."),
      images: SubscriptionRef.changes(images),
      serverImage: Option.none(),
    });
    const until = (count: number) =>
      Effect.repeat(Effect.andThen(passing, onServer), { until: (all) => all.length === count });

    yield* Layer.build(RecordImages.pipe(Layer.provide(workspaces)));
    yield* until(0);
    yield* SubscriptionRef.set(images, [folder(builtAt(2))]);
    expect(yield* until(1)).toMatchObject([{ recipe: "recipe", state: builtAt(2) }]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("has no images of its own where commands don't run in sandboxes", () =>
  Effect.gen(function* () {
    const { images } = yield* Workspaces;

    expect(yield* Stream.runCollect(images)).toEqual([[]]);
  }).pipe(Effect.provide(Workspaces.layerLocal)),
);
