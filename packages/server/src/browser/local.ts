import { Context, Duration, Effect, Layer, Semaphore } from "effect";

import { lumkin } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import { Chrome } from "./chrome.ts";
import { type BrowserProvider, CantBrowse } from "./providers.ts";
import { startBrowser } from "./running.ts";
import { whyStopped } from "./stopped.ts";

const mostOpen = 2;

export const localBrowserReaching = (alsoReach: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { ready, newFolder } = yield* Chrome;
    const installedIn = yield* runtime;
    const places = yield* Semaphore.make(mostOpen);
    const place = Effect.acquireRelease(places.takeIfAvailable(1), (taken) =>
      taken ? places.release(1) : Effect.void,
    );

    return {
      staysOpen: Duration.minutes(5),
      start: Effect.fnUntraced(function* (memberId) {
        if (!(yield* place)) {
          return yield* new CantBrowse({
            why: "The browser is in use in other threads. Try again in a few minutes.",
          });
        }
        const executable = yield* ready(memberId).pipe(
          Effect.mapError(({ why }) => new CantBrowse({ why })),
        );
        const browser = yield* startBrowser(lumkin("browser"), {
          type: "own",
          launch: { runtime: installedIn, executable, folder: yield* newFolder, alsoReach },
        }).pipe(Effect.mapError((stopped) => new CantBrowse({ why: whyStopped(stopped) })));

        return { ...browser, where: "on Lumkin's server", gone: Effect.never };
      }),
    } satisfies BrowserProvider;
  });

export class LocalBrowser extends Context.Service<LocalBrowser, BrowserProvider>()(
  "lumkin/browser/LocalBrowser",
) {
  static readonly layer = Layer.effect(LocalBrowser, localBrowserReaching([]));
}
