import { Duration, Effect } from "effect";

import { runtime } from "#unpacked.ts";
import { Chrome } from "./chrome.ts";
import { type BrowserProvider, CantBrowse } from "./providers.ts";

export const localBrowserReaching = (alsoReach: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { ready, newFolder } = yield* Chrome;
    const installedIn = yield* runtime;

    return {
      name: "local",
      about: "local runs on Lumkin's server and isn't signed in anywhere.",
      mostOpen: 2,
      staysOpen: Duration.minutes(5),
      start: Effect.fnUntraced(
        function* (memberId) {
          const executable = yield* ready(memberId);

          return {
            launch: { runtime: installedIn, executable, folder: yield* newFolder, alsoReach },
          };
        },
        Effect.mapError(({ why }) => new CantBrowse({ why })),
      ),
    } satisfies BrowserProvider;
  });

export const localBrowser = localBrowserReaching([]);
