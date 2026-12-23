import { Schema } from "effect";

import { Id } from "@lumkin/api/ids.ts";

const Place = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("server") }),
  Schema.Struct({
    kind: Schema.Literal("bucket"),
    id: Id,
    name: Schema.String,
    host: Schema.String,
  }),
]);

export type Place = typeof Place.Type;

export const FilesKept = Schema.Union([
  Schema.Struct({ step: Schema.Literal("kept"), place: Place }),
  Schema.Struct({ step: Schema.Literal("moving"), place: Place, old: Place }),
  Schema.Struct({
    step: Schema.Literals(["moved", "deleting"]),
    place: Place,
    old: Place,
    files: Schema.Int,
    size: Schema.Finite,
    lost: Schema.Int,
  }),
]);

export type FilesKept = typeof FilesKept.Type;

export const onServer: Place = { kind: "server" };

export const atStart: FilesKept = { step: "kept", place: onServer };

export const samePlace = (one: Place, other: Place) =>
  one.kind === "bucket" && other.kind === "bucket" ? one.id === other.id : one.kind === other.kind;

export const movingTo = (kept: FilesKept, place: Place): FilesKept | null => {
  switch (kept.step) {
    case "kept":
      return { step: "moving", place, old: kept.place };
    case "moving":
    case "moved":
      return samePlace(kept.old, place)
        ? { step: "moving", place: kept.old, old: kept.place }
        : null;
    case "deleting":
      return null;
  }
};
