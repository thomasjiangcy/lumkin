import { Context, Data, Duration, type Effect, type Stream } from "effect";

import type { Origin } from "@lumkin/api/content.ts";

export class SourceUnavailable extends Data.TaggedError("SourceUnavailable") {}

export class SourceGone extends Data.TaggedError("SourceGone") {}

export interface FileSource<O extends Origin> {
  readonly name: string;
  readonly fetch: (
    origin: O,
  ) => Effect.Effect<Stream.Stream<Uint8Array, SourceUnavailable>, SourceUnavailable | SourceGone>;
}

export class FileSources extends Context.Service<
  FileSources,
  { readonly [S in Origin["source"]]: FileSource<Extract<Origin, { readonly source: S }>> }
>()("lumkin/FileSources") {}

export const DownloadTime = Context.Reference<Duration.Duration>("lumkin/DownloadTime", {
  defaultValue: () => Duration.minutes(2),
});
