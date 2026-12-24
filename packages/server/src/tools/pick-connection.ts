import { Effect, Option } from "effect";

import { accountOf, type Connector } from "#connections/connectors.ts";
import { ToolFailed } from "./tool.ts";

const failed = (message: string) => new ToolFailed({ message });

export const pickConnection = Effect.fnUntraced(function* (
  connectors: ReadonlyArray<Connector>,
  service: string,
  account: string | undefined,
) {
  const connector = connectors.find(({ name }) => name === service);
  const connections = yield* connector?.connections ?? Effect.succeed([]);
  const accounts = connections.map(accountOf);
  const [first] = connections;

  if (first === undefined) {
    const reason = yield* connector?.blockedReason ?? Effect.succeedNone;

    return yield* failed(Option.getOrElse(reason, () => `${service} isn't connected.`));
  }
  if (account === undefined && connections.length > 1) {
    return yield* failed(`Say which account: ${accounts.join(" or ")}.`);
  }
  const found =
    account === undefined || accountOf(first) === ""
      ? first
      : connections.find((each) => accountOf(each) === account);

  return found ?? (yield* failed(`${account} isn't connected. Connected: ${accounts.join(", ")}.`));
});
