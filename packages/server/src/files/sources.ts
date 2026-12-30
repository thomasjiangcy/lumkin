import { Context, Data, Duration, Effect, Layer, type Stream } from "effect";

import type { Origin } from "@lumkin/api/content.ts";

export class SourceUnavailable extends Data.TaggedError("SourceUnavailable") {}

export class SourceGone extends Data.TaggedError("SourceGone") {}

export class SourceNeedsSetup extends Data.TaggedError("SourceNeedsSetup")<{
  readonly upTo: number;
}> {}

export interface FileSource {
  readonly source: string;
  readonly name: string;
  readonly fetch: (
    ref: Origin["ref"],
    size?: number,
  ) => Stream.Stream<Uint8Array, SourceUnavailable | SourceGone | SourceNeedsSetup>;
}

export const FileSources = Context.Reference<ReadonlyMap<string, FileSource>>(
  "lumkin/FileSources",
  { defaultValue: () => new Map() },
);

export const fileSourcesFrom = <R>(
  ...sources: ReadonlyArray<Effect.Effect<FileSource, never, R>>
) =>
  Layer.effect(
    FileSources,
    Effect.map(Effect.all(sources), (all) => new Map(all.map((each) => [each.source, each]))),
  );

export const downloadTime = Duration.minutes(2);

export const largeFile = 20 * 1024 ** 2;
