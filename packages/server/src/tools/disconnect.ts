import { Effect, Option, Schema } from "effect";

import { accountOf, type Connector } from "#connections/connectors.ts";
import { AskOwner, makeTool, ToolFailed } from "./tool.ts";

const failed = (message: string) => new ToolFailed({ message });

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
        const connector = offered.find(({ name }) => name === service);
        const connected = yield* connector?.connected ?? Effect.succeed([]);
        const accounts = connected.map(accountOf);
        const [first] = connected;

        if (first === undefined) {
          const reason = yield* connector?.blockedReason ?? Effect.succeedNone;

          return yield* failed(Option.getOrElse(reason, () => `${service} isn't connected.`));
        }
        if (account === undefined && connected.length > 1) {
          return yield* failed(`Say which account: ${accounts.join(" or ")}.`);
        }
        const from =
          account === undefined || accountOf(first) === ""
            ? first
            : connected.find((each) => accountOf(each) === account);

        return yield* from === undefined
          ? failed(`${account} isn't connected. Connected: ${accounts.join(", ")}.`)
          : new AskOwner({ asking: { kind: "disconnect", from } });
      }),
  });
};
