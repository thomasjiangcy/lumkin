import { Effect } from "effect";

import type { Connector } from "#connections/connectors.ts";

export const modelConnector = Effect.succeed<Connector>({
  name: "model",
  about:
    '"model" is a provider to think with, such as their ChatGPT or Claude plan: once connected, you think with it. To switch to one already connected, change the model.provider setting instead.',
});
