import { Cause, Schema } from "effect";

export const System = Schema.Literals(["linux"]);

export type Snapshot = {
  readonly id: string;
  readonly name: string;
  readonly os: typeof System.Type;
};

export const lumkinWorkspace: Snapshot = {
  id: "68d7f76d-b95d-4c1d-9576-eafabadb3830",
  name: "lumkin-workspace",
  os: "linux",
};

export const lumkinBase: Snapshot = {
  id: "ee30a230-fc90-4911-8548-4c11eeae6ca0",
  name: "lumkin-base",
  os: "linux",
};

export const ImageState = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["building", "no-room"]) }),
  Schema.Struct({ type: Schema.Literal("failed"), because: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("ready"),
    builtAt: Schema.Int,
    size: Schema.NullOr(Schema.Int),
  }),
]);
export type ImageState = typeof ImageState.Type;

export const Image = Schema.Struct({
  snapshot: Schema.String,
  format: Schema.Literals(["folder", "smolmachine"]),
  arch: Schema.String,
  recipe: Schema.String,
  state: ImageState,
});
export type Image = typeof Image.Type;

export const isReady = ({ state }: { readonly state: ImageState }) => state.type === "ready";

export const withAttempt = (images: ReadonlyArray<Image>, attempt: Image) => [
  ...images.filter(isReady),
  attempt,
];

const longestReason = 500;

export const failedWith = (cause: Cause.Cause<unknown>): ImageState => {
  const error = Cause.squash(cause);

  return {
    type: "failed",
    because: (error instanceof Error ? error.message : String(error)).slice(-longestReason),
  };
};
