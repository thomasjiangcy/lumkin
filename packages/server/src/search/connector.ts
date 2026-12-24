import { Effect } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { SearchProvider } from "./search.ts";

export const searchConnector = Effect.map(
  SearchProvider,
  ({ name, hasKey, forget }): Connector => ({
    name: "search",
    about:
      '"search" gives you more web searches than the free ones, through an account of their own: only when they want more. To stop searching the web, change the search.enabled setting instead.',
    connections: Effect.map(hasKey, (yes) =>
      yes ? [{ kind: "search", refused: false, withKey: true }] : [],
    ),
    disconnect: () =>
      Effect.as(forget, {
        result: `The owner disconnected their ${name} account. You can still search the web, up to a lower limit.`,
      }),
  }),
);
