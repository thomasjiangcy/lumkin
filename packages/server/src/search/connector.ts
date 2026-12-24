import { Effect } from "effect";

import type { Connector } from "#connections/connectors.ts";

export const searchConnector = Effect.succeed<Connector>({
  name: "search",
  about:
    '"search" gives you more web searches than the free ones, through an account of their own: only when they want more.',
});
