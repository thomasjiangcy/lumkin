import { Effect, Option } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { Kernel } from "#connections/kernel.ts";

export const connectedResult =
  "The owner connected Kernel, so browser__open can open pages there when a site refuses.";

export const kernelConnector = Effect.map(Kernel, ({ key, forget }): Connector => ({
  name: "browser",
  about:
    '"browser" lets browser__open use Kernel, which runs browsers in the cloud, for sites that refuse you: only when they want that.',
  connections: Effect.map(Effect.orDie(key), (saved) =>
    Option.isSome(saved) ? [{ kind: "browser" }] : [],
  ),
  disconnect: () =>
    Effect.as(Effect.orDie(forget), {
      result:
        "The owner disconnected Kernel. You can still open pages in the browser, but not on Kernel.",
    }),
}));
