import { randomUUID } from "node:crypto";

import { Clock, Context, Effect, Layer, Schema, Semaphore, Stream, SubscriptionRef } from "effect";
import { type SqlError, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";

export const PackageName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9.+-]*[a-z0-9+]$/),
  Schema.isMaxLength(100),
);

const Package = Schema.Struct({
  snapshot: Id,
  manager: Schema.Literal("apt"),
  name: PackageName,
  memberId: Id,
  createdAt: Schema.Int,
});
type Package = typeof Package.Type;

type Change = {
  readonly snapshot: string;
  readonly names: ReadonlyArray<typeof PackageName.Type>;
  readonly memberId: string;
};

export type Extras = {
  readonly now: Effect.Effect<ReadonlyArray<string>>;
  readonly changes: Stream.Stream<ReadonlyArray<string>>;
};

export const noExtras: Extras = { now: Effect.succeed([]), changes: Stream.empty };

const make = Effect.gen(function* () {
  const control = yield* Control;
  const oneAtATime = yield* Semaphore.make(1);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Package,
    execute: () => control`
      select snapshot_id as snapshot, manager, name, member_id as memberId, created_at as createdAt
      from snapshot_packages where removed_at is null order by name
    `,
  });
  const all = yield* SubscriptionRef.make(yield* read(undefined));

  const changing = <E>(change: Effect.Effect<void, E>) =>
    change.pipe(
      Effect.andThen(read(undefined)),
      Effect.flatMap((packages) => SubscriptionRef.set(all, packages)),
      (changing) => oneAtATime.withPermit(changing),
    );

  const add = Effect.fn("snapshots.addPackages")(function* ({ snapshot, names, memberId }: Change) {
    const now = yield* Clock.currentTimeMillis;

    yield* Effect.forEach(
      names,
      (name) => control`
        insert into snapshot_packages ${control.insert({
          id: randomUUID(),
          snapshot_id: snapshot,
          manager: "apt",
          name,
          member_id: memberId,
          created_at: now,
        })} on conflict do nothing
      `,
      { discard: true },
    ).pipe((adding) => control.withTransaction(adding), changing);
  });

  const remove = Effect.fn("snapshots.removePackages")(function* ({
    snapshot,
    names,
    memberId,
  }: Change) {
    const now = yield* Clock.currentTimeMillis;

    yield* Effect.asVoid(control`
      update snapshot_packages set removed_at = ${now}, removed_by = ${memberId}
      where snapshot_id = ${snapshot} and removed_at is null and ${control.in("name", names)}
    `).pipe(changing);
  });

  const extrasOf = (snapshot: string): Extras => {
    const namesIn = (packages: ReadonlyArray<Package>) =>
      packages.filter((each) => each.snapshot === snapshot).map(({ name }) => name);

    return {
      now: Effect.map(SubscriptionRef.get(all), namesIn),
      changes: Stream.changes(Stream.map(SubscriptionRef.changes(all), namesIn)),
    };
  };

  return { all: SubscriptionRef.get(all), add, remove, extrasOf };
});

type Changed = Effect.Effect<void, SqlError.SqlError | Schema.SchemaError>;

export class SnapshotPackages extends Context.Service<
  SnapshotPackages,
  {
    readonly all: Effect.Effect<ReadonlyArray<Package>>;
    readonly add: (change: Change) => Changed;
    readonly remove: (change: Change) => Changed;
    readonly extrasOf: (snapshot: string) => Extras;
  }
>()("lumkin/snapshots/SnapshotPackages") {
  static readonly layer = Layer.effect(SnapshotPackages, make);
}
