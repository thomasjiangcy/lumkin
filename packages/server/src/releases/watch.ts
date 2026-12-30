import { Duration, Effect, Layer, Schedule, Stream } from "effect";

import { asOperator } from "#member/operator.ts";
import { readSettings } from "#settings.ts";
import { Updates } from "#updates.ts";
import { newsOf } from "./news.ts";
import { ReleaseNotices } from "./notices.ts";
import { isRelease } from "./releases.ts";
import { Services } from "./services.ts";
import { tellAboutUpdate } from "./telling.ts";
import { newest } from "./update.ts";

const looksEvery = Duration.minutes(1);

const look = Effect.gen(function* () {
  const { "releases.notify": wanted } = yield* asOperator(readSettings());

  if (!wanted) {
    return;
  }
  const { isNews, found } = yield* ReleaseNotices;
  const version = yield* newest;

  if (yield* isNews(version)) {
    yield* found(version, yield* newsOf(version));
    yield* Effect.logInfo(`Lumkin ${version} is out`);
  }
}).pipe(Effect.catchCause((cause) => Effect.logDebug("Couldn't look for a new release", cause)));

export const WatchReleases = Layer.effectDiscard(
  Effect.gen(function* () {
    const { changes, running } = yield* ReleaseNotices;
    const { find } = yield* Services;

    yield* changes.pipe(
      Stream.runForEach(() =>
        asOperator(Effect.flatMap(Updates, ({ send }) => send({ type: "release-changed" }))),
      ),
      Effect.forkScoped,
    );

    yield* Stream.merge(changes, Stream.succeed(undefined)).pipe(
      Stream.runForEach(() =>
        Effect.catchCause(tellAboutUpdate(running), (cause) =>
          Effect.logWarning("Couldn't tell the owner that an update failed", cause),
        ),
      ),
      Effect.forkScoped,
    );

    if (!isRelease(running)) {
      return;
    }
    yield* Effect.gen(function* () {
      if ((yield* find(process.execPath)).length > 0) {
        yield* Effect.repeat(look, Schedule.spaced(looksEvery));
      }
    }).pipe(Effect.forkScoped);
  }),
);
