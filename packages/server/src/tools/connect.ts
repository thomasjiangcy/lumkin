import { Effect, Option, Schema } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

export const connect = (connectors: ReadonlyArray<Connector>) =>
  makeTool({
    name: "settings__connect",
    description: [
      "Asks the owner to connect a service, with a card in the thread, and waits for them.",
      ...connectors.map(({ about }) => about),
    ].join(" "),
    parameters: Schema.Struct({ service: Schema.Literals(connectors.map(({ name }) => name)) }),
    replay: "safe",
    run: ({ service }) =>
      Effect.gen(function* () {
        const whyBlocked = yield* (
          connectors.find(({ name }) => name === service)?.whyBlocked ?? Effect.succeedNone
        );

        return yield* Option.isSome(whyBlocked)
          ? new ToolFailed({ message: whyBlocked.value })
          : new AskOwner({ asking: { kind: service } });
      }),
  });
