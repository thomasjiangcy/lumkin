import { Duration, Effect, Option } from "effect";

import { CantBrowse, type SpareBrowser } from "#browser/providers.ts";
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
        return yield* new CantBrowse({ why: "Kernel isn't connected." });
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
    isConnected: Effect.map(key, Option.isSome),
    start,
  } satisfies SpareBrowser;
});
