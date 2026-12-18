import { Context, Data, Duration, Effect, Layer, type Stream } from "effect";

import type { Origin } from "@lumkin/api/content.ts";

export class SourceUnavailable extends Data.TaggedError("SourceUnavailable") {}

export class SourceGone extends Data.TaggedError("SourceGone") {}

export interface FileSource {
  readonly source: string;
  readonly name: string;
  readonly fetch: (
    ref: Origin["ref"],
  ) => Effect.Effect<Stream.Stream<Uint8Array, SourceUnavailable>, SourceUnavailable | SourceGone>;
}

export class FileSources extends Context.Service<FileSources, ReadonlyMap<string, FileSource>>()(
  "lumkin/FileSources",
) {
  static readonly layerFrom = <R>(...sources: ReadonlyArray<Effect.Effect<FileSource, never, R>>) =>
    Layer.effect(
      FileSources,
      Effect.map(Effect.all(sources), (all) => new Map(all.map((each) => [each.source, each]))),
    );
}

export const DownloadTime = Context.Reference<Duration.Duration>("lumkin/DownloadTime", {
  defaultValue: () => Duration.minutes(2),
});
