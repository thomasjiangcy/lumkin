import { Effect } from "effect";

import { canReturnTo } from "#pages/addresses.ts";

export const goToSignIn = Effect.runSync(
  Effect.cached(
    Effect.sync(() => {
      const here = `${location.pathname}${location.search}`;

      location.replace(
        canReturnTo(here) ? `/sign-in?next=${encodeURIComponent(here)}` : "/sign-in",
      );
    }),
  ),
);
