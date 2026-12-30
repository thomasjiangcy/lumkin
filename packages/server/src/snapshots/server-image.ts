import type { Effect } from "effect";

import type { ImageState } from "./image.ts";

export type ServerImage = {
  readonly comesWith: ReadonlyArray<string>;
  readonly tryAdding: (
    names: ReadonlyArray<string>,
  ) => Effect.Effect<void, { readonly message: string }>;
  readonly settled: Effect.Effect<ImageState>;
};
