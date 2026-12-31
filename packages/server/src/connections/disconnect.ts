import { Effect, Option } from "effect";

import type { Disconnecting } from "@lumkin/api";
import { Credentials } from "#credentials/credentials.ts";
import { remove } from "#machines/machines.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, disconnectAsked } from "#thread/asks.ts";
import { Updates } from "#updates.ts";
import { accountOf, Connectors, type Disconnected } from "./connectors.ts";
import { accountGone } from "./permissions.ts";

const letGo = Effect.fn("disconnect.letGo")(function* (from: typeof Disconnecting.Type) {
  if (from.kind === "machine") {
    yield* remove(from.id);

    return {
      result: `The owner removed ${from.name}. It can't connect anymore.`,
    } satisfies Disconnected;
  }
  if (from.kind === "credential") {
    yield* Effect.orDie((yield* Credentials).remove(from));

    return {
      result: `The owner removed ${from.name}. $${from.variable} is gone.`,
    } satisfies Disconnected;
  }
  const connector = (yield* Connectors).find(({ name }) => name === from.kind);

  return yield* (
    connector?.disconnect?.(accountOf(from)) ??
    Effect.die(new Error(`Nothing disconnects ${from.kind}`))
  );
});

export const disconnect = Effect.fn("disconnect.accept")(function* (
  threadId: string,
  toolCallId: string,
) {
  const asked = yield* disconnectAsked(threadId, toolCallId);

  if (Option.isNone(asked)) {
    return false;
  }
  const { from } = asked.value;
  const { result, afterwards }: Disconnected = yield* letGo(from);

  yield* acceptAsk(threadId, toolCallId, result);
  if (from.kind === "google") {
    yield* accountGone(from.kind, from.account);
  }
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  yield* carryOn(threadId);
  yield* afterwards ?? Effect.void;

  return true;
});
