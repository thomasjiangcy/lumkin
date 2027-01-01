import { Context, Effect, Layer, Option, PubSub, Stream } from "effect";

import { Control } from "#control/control.ts";
import { setShared, sharedSetting } from "#control/settings.ts";
import { version } from "#version.ts";
import type { FoundRelease, News } from "./found.ts";
import { isNewer } from "./releases.ts";
import type { UpdateRequest } from "./request.ts";
import { UpdateRequests } from "./requests.ts";

export interface Notice {
  readonly version: string;
  readonly news: typeof News.Type;
  readonly step: "ready" | "updating" | "failed";
}

const nothing: typeof News.Type = { en: [], "zh-Hans": [] };

export const noticeOf = (
  running: string,
  found: FoundRelease | undefined,
  request: UpdateRequest | undefined,
): Option.Option<Notice> => {
  if (request !== undefined && request.step !== "failed") {
    const news = found?.version === request.to ? found.news : nothing;

    return Option.some({ version: request.to, news, step: "updating" });
  }
  if (found === undefined || found.skipped || !isNewer(found.version, running)) {
    return Option.none();
  }
  const { version, news } = found;

  return Option.some({ version, news, step: request?.to === version ? "failed" : "ready" });
};

export class ReleaseNotices extends Context.Service<
  ReleaseNotices,
  {
    readonly running: string;
    readonly current: Effect.Effect<Option.Option<Notice>>;
    readonly latest: Effect.Effect<Option.Option<Notice>>;
    readonly isNews: (version: string) => Effect.Effect<boolean>;
    readonly found: (version: string, news: typeof News.Type) => Effect.Effect<void>;
    readonly update: (version: string) => Effect.Effect<boolean>;
    readonly skip: (version: string) => Effect.Effect<boolean>;
    readonly changes: Stream.Stream<void>;
  }
>()("lumkin/ReleaseNotices") {
  static readonly layerFor = (running: string) =>
    Layer.effect(
      ReleaseNotices,
      Effect.gen(function* () {
        const control = yield* Control;
        const { request, changes: requestChanges } = yield* UpdateRequests;
        const changes = yield* PubSub.sliding<void>(1);
        const here = <A, E>(effect: Effect.Effect<A, E, Control>) =>
          Effect.orDie(Effect.provideService(effect, Control, control));

        const found = Effect.map(sharedSetting("release.found"), Option.getOrUndefined);

        const noticeFrom = (seen: (release: FoundRelease) => FoundRelease) =>
          Effect.gen(function* () {
            const asked = Option.getOrUndefined(yield* sharedSetting("update.request"));
            const release = yield* found;

            return noticeOf(running, release && seen(release), asked);
          }).pipe(here);

        const current = noticeFrom((release) => release);
        const latest = noticeFrom((release) => ({ ...release, skipped: false }));

        const save = (release: FoundRelease) =>
          Effect.andThen(
            here(setShared("release.found", release)),
            PubSub.publish(changes, undefined),
          );

        const isOpen = (version: string, notice: typeof current) =>
          Effect.map(
            notice,
            Option.exists((notice) => notice.version === version && notice.step !== "updating"),
          );

        return {
          running,
          current,
          latest,
          changes: Stream.merge(Stream.fromPubSub(changes), requestChanges),
          isNews: (version) =>
            Effect.map(
              here(found),
              (before) =>
                isNewer(version, running) &&
                (before === undefined || isNewer(version, before.version)),
            ),
          found: (version, news) => save({ version, news, skipped: false }),
          update: Effect.fn("releases.update")(function* (version: string) {
            const open = yield* isOpen(version, latest);
            const release = yield* here(found);

            if (open && release !== undefined) {
              yield* request(version);
              yield* save({ ...release, skipped: false });
            }
            return open;
          }),
          skip: Effect.fn("releases.skip")(function* (version: string) {
            const open = yield* isOpen(version, current);
            const release = yield* here(found);

            if (open && release !== undefined) {
              yield* save({ ...release, skipped: true });
            }
            return open;
          }),
        };
      }),
    );

  static readonly layer = this.layerFor(version);
}
