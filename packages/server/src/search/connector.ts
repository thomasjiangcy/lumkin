import { Effect, Option } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { Parallel } from "#connections/parallel.ts";

export const connectedResult =
  "The owner connected their Parallel account, so you can search the web more.";

export const searchConnector = Effect.map(Parallel, ({ key, forget }): Connector => {
  const hasKey = Effect.map(Effect.orDie(key), Option.isSome);

  return {
    name: "search",
    about:
      '"search" gives you more web searches than the free ones, through an account of their own: only when they want more. To stop searching the web, change the search.enabled setting instead.',
    status: Effect.map(hasKey, (yes) => (yes ? [{ kind: "search", refused: false }] : [])),
    connected: Effect.map(hasKey, (yes) => (yes ? [{ kind: "search", withKey: true }] : [])),
    disconnect: () =>
      Effect.as(Effect.orDie(forget), {
        result:
          "The owner disconnected their Parallel account. You can still search the web, up to a lower limit.",
      }),
  };
});
