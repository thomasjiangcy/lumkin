import { Effect, Schema } from "effect";

import { Disconnecting } from "@lumkin/api";
import type { Connector } from "#connections/connectors.ts";
import { pickConnection } from "./pick-connection.ts";
import { AskOwner, makeTool } from "./tool.ts";

const encodeDisconnecting = Schema.encodeEffect(Disconnecting);

export const disconnect = (connectors: ReadonlyArray<Connector>) => {
  const offered = connectors.filter((connector) => connector.disconnect !== undefined);

  return makeTool({
    name: "settings__disconnect",
    description:
      "Disconnects a service the owner connected with settings__connect, when they ask. It shows them a card in the thread to confirm, which says what changes, and waits for their answer.",
    parameters: Schema.Struct({
      service: Schema.Literals(offered.map(({ name }) => name)),
      account: Schema.optionalKey(
        Schema.String.annotate({
          description:
            "Which one, when several are connected, such as an email address. Without it, you're told which there are.",
        }),
      ),
    }),
    replay: "safe",
    run: ({ service, account }) =>
      Effect.gen(function* () {
        const found = yield* pickConnection(offered, service, account);

        return yield* new AskOwner({
          asking: { kind: "disconnect", from: yield* Effect.orDie(encodeDisconnecting(found)) },
        });
      }),
  });
};
