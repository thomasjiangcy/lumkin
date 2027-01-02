import { Effect } from "effect";

import type { Connector } from "#connections/connectors.ts";

export const imagesConnector = Effect.succeed<Connector>({
  name: "images",
  about: `"images" is a provider to generate images with. It's one of the same providers as "model", so to disconnect it, disconnect that.`,
});
