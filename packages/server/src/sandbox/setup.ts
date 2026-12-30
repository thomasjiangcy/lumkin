import { Schema } from "effect";

import { Image, isReady, type Snapshot, System } from "#snapshots/image.ts";

const kind = { os: System, arch: Schema.String };

export const Runs = Schema.Union([
  Schema.Struct({ ...kind, can: Schema.Literal(true) }),
  Schema.Struct({
    ...kind,
    can: Schema.Literal(false),
    why: Schema.Literals(["system", "virtualization", "permission"]),
  }),
]);
export type Runs = typeof Runs.Type;
export type WhyNot = Extract<Runs, { can: false }>["why"];

export const Setup = Schema.Struct({ runs: Schema.Array(Runs), images: Schema.Array(Image) });
export type Setup = typeof Setup.Type;

export type Startable = {
  readonly runs: ReadonlyArray<Runs>;
  readonly images: ReadonlyArray<Pick<Image, "snapshot" | "state">>;
};

export const canStart = ({ runs, images }: Startable, { id, os }: Snapshot) =>
  runs.some((run) => run.can && run.os === os) &&
  images.some((image) => image.snapshot === id && isReady(image));
