import { Schema } from "effect";

const System = Schema.Literals(["linux"]);

export type Snapshot = { readonly name: string; readonly os: typeof System.Type };

export const lumkinBase: Snapshot = { name: "lumkin-base", os: "linux" };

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

export const SnapshotState = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["absent", "preparing", "ready", "no-room"]) }),
  Schema.Struct({ type: Schema.Literal("failed"), because: Schema.String }),
]);
export type SnapshotState = typeof SnapshotState.Type;

export const Setup = Schema.Struct({
  runs: Schema.Array(Runs),
  snapshots: Schema.Array(Schema.Struct({ name: Schema.String, state: SnapshotState })),
});
export type Setup = typeof Setup.Type;

export const canStart = ({ runs, snapshots }: Setup, snapshot: Snapshot) =>
  runs.some(({ os, can }) => can && os === snapshot.os) &&
  snapshots.some(({ name, state }) => name === snapshot.name && state.type === "ready");
