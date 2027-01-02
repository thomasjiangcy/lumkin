import { Data, type Effect } from "effect";

import type { NotListed, Listed } from "#model/providers/source.ts";
import type { SecretError } from "#secrets/store.ts";

export const aspectRatios = ["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"] as const;
export const sizes = ["1K", "2K", "4K"] as const;

export interface Picture {
  readonly mediaType: string;
  readonly data: Uint8Array;
}

export interface Wanted {
  readonly prompt: string;
  readonly from: ReadonlyArray<Picture>;
  readonly aspectRatio: (typeof aspectRatios)[number] | undefined;
  readonly size: (typeof sizes)[number] | undefined;
}

export class NotGenerated extends Data.TaggedError("NotGenerated")<{ readonly why: string }> {}

export interface ImageSource<Connection> {
  readonly defaultModel: string;
  readonly isReady: Effect.Effect<boolean, SecretError, Connection>;
  readonly list: Effect.Effect<ReadonlyArray<Listed>, NotListed, Connection>;
  readonly generate: (
    model: string,
    wanted: Wanted,
  ) => Effect.Effect<Uint8Array, NotGenerated | SecretError, Connection>;
}
