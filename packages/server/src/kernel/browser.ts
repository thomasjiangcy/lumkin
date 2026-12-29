import { Duration, Effect, Option } from "effect";

import { type BrowserProvider, CantBrowse } from "#browser/providers.ts";
import { startBrowser } from "#browser/running.ts";
import { whyStopped } from "#browser/stopped.ts";
import { Kernel } from "#connections/kernel.ts";
import { lumkin } from "#programs.ts";
import { runtime } from "#unpacked.ts";

export const kernelBrowser = Effect.gen(function* () {
  const kernel = yield* Kernel;
  const installedIn = yield* runtime;
  const key = Effect.orDie(kernel.key);

  const start = Effect.fnUntraced(
    function* () {
      const saved = yield* key;

      if (Option.isNone(saved)) {
        return yield* new CantBrowse({
          why: 'It isn\'t connected. Offer once, in one short line, to set it up. Only if they say yes, use settings__connect with "browser".',
        });
      }
      if (!(yield* kernel.creditLeft(saved.value))) {
        return yield* new CantBrowse({ why: "This month's free credit on Kernel is used up." });
      }
      const { address } = yield* Effect.acquireRelease(kernel.make(saved.value), ({ id }) =>
        kernel
          .remove(saved.value, id)
          .pipe(
            Effect.catch(({ message }) =>
              Effect.logWarning(`Couldn't close a browser on Kernel: ${message}`),
            ),
          ),
      );
      const browser = yield* startBrowser(lumkin("browser"), {
        type: "elsewhere",
        connect: { runtime: installedIn, address },
      });

      return { ...browser, where: "on Kernel", gone: Effect.never };
    },
    Effect.tapErrorTag("KernelFailed", ({ message }) =>
      Effect.logWarning(`Couldn't open a browser on Kernel: ${message}`),
    ),
    Effect.catchTags({
      KernelKeyRefused: () => new CantBrowse({ why: "Kernel doesn't accept their key any more." }),
      KernelFailed: ({ message }) => new CantBrowse({ why: message }),
      Stopped: (stopped) => new CantBrowse({ why: whyStopped(stopped) }),
    }),
  );

  return {
    limitedAs: "kernel",
    staysOpen: Duration.minutes(5),
    start,
  } satisfies BrowserProvider;
});
