import { randomUUID } from "node:crypto";

import { Clock, Effect, Layer, Schema, Stream } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { type Image, ImageState } from "./image.ts";

const Kept = Schema.Struct({
  id: Id,
  snapshot: Id,
  machineId: Schema.NullOr(Id),
  name: Schema.String,
  format: Schema.String,
  arch: Schema.String,
  recipe: Schema.String,
  state: Schema.String,
  failure: Schema.NullOr(Schema.String),
  size: Schema.NullOr(Schema.Int),
  builtAt: Schema.NullOr(Schema.Int),
  changedAt: Schema.Int,
});
type Kept = typeof Kept.Type;

const kept = Effect.gen(function* () {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Kept,
    execute: () => control`
      select snapshot_images.id, snapshot_id as snapshot, machine_id as machineId, snapshots.name,
        format, arch, recipe_hash as recipe, state, failure, size_bytes as size,
        built_at as builtAt, changed_at as changedAt
      from snapshot_images join snapshots on snapshots.id = snapshot_id
      where snapshot_images.removed_at is null
      order by built_at is null, snapshots.name
    `,
  });

  return yield* find(undefined);
});

const columnsOf = (state: ImageState) => ({
  state: state.type,
  failure: state.type === "failed" ? state.because : null,
  size_bytes: state.type === "ready" ? state.size : null,
  built_at: state.type === "ready" ? state.builtAt : null,
});

const isSame = (image: Image, row: Kept) =>
  image.snapshot === row.snapshot &&
  image.format === row.format &&
  image.arch === row.arch &&
  image.recipe === row.recipe;

export const recordImages = Effect.fn("snapshots.recordImages")(function* (
  machineId: string | null,
  images: ReadonlyArray<Image>,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control.withTransaction(
    Effect.gen(function* () {
      const left = new Set((yield* kept).filter((row) => row.machineId === machineId));

      for (const image of images) {
        const columns = columnsOf(image.state);
        const alike = [...left].filter((row) => isSame(image, row));
        const row =
          alike.find(({ builtAt }) => builtAt === columns.built_at) ??
          alike.find(({ builtAt }) => builtAt === null);

        if (row === undefined) {
          yield* control`insert into snapshot_images ${control.insert({
            id: randomUUID(),
            snapshot_id: image.snapshot,
            machine_id: machineId,
            format: image.format,
            arch: image.arch,
            recipe_hash: image.recipe,
            ...columns,
            changed_at: now,
            created_at: now,
          })}`;
          continue;
        }
        left.delete(row);
        yield* control`
          update snapshot_images set ${control.update({
            ...columns,
            changed_at:
              row.state === columns.state && row.failure === columns.failure ? row.changedAt : now,
          })} where id = ${row.id}
        `;
      }
      for (const { id } of left) {
        yield* control`update snapshot_images set removed_at = ${now} where id = ${id}`;
      }
    }),
  );
});

const stateIn = Schema.decodeUnknownEffect(ImageState);

export const allImages = Effect.fn("snapshots.allImages")(function* () {
  return yield* Effect.forEach(yield* kept, ({ state, failure, size, builtAt, ...image }) =>
    Effect.map(stateIn({ type: state, because: failure, size, builtAt }), (state) => ({
      ...image,
      state,
    })),
  );
});

export type KeptImage = Effect.Success<ReturnType<typeof allImages>>[number];

export const RecordImages = Layer.effectDiscard(
  Effect.gen(function* () {
    const { images } = yield* Workspaces;

    yield* images.pipe(
      Stream.runForEach((all) =>
        Effect.catchCause(recordImages(null, all), (cause) =>
          Effect.logWarning("Couldn't save which images this server has", cause),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
