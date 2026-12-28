import { Effect, Option, Schema } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { cardMessage } from "./card-message.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

export const connect = (connectors: ReadonlyArray<Connector>) =>
  makeTool({
    name: "settings__connect",
    description: [
      "Asks the owner to connect a service, with a card in the thread, and waits for them.",
      ...connectors.map(({ about }) => about),
    ].join(" "),
    parameters: Schema.Struct({
      service: Schema.Literals(connectors.map(({ name }) => name)),
      message: cardMessage,
    }),
    replay: "safe",
    run: ({ service, message }) =>
      Effect.gen(function* () {
        const blockedReason = yield* (
          connectors.find(({ name }) => name === service)?.blockedReason ?? Effect.succeedNone
        );

        return yield* Option.isSome(blockedReason)
          ? new ToolFailed({ message: blockedReason.value })
          : new AskOwner({ asking: { kind: service, message } });
      }),
  });
