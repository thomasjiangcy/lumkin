import { Context, Data, Effect, Layer, Option } from "effect";

import type { Connection, ConnectionKind, Disconnecting } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import type { Sections } from "#prompt/sections.ts";

export class Unreachable extends Data.TaggedError("Unreachable") {}

export interface Disconnected {
  readonly result: string;
  readonly afterwards?: Effect.Effect<void>;
}

export interface Connector {
  readonly name: typeof ConnectionKind.Type;
  readonly about: string;
  readonly blockedReason?: Effect.Effect<Option.Option<string>>;
  readonly instructions?: Effect.Effect<Sections>;
  readonly status?: Effect.Effect<ReadonlyArray<typeof Connection.Type>>;
  readonly connected?: Effect.Effect<ReadonlyArray<typeof Disconnecting.Type>>;
  readonly disconnect?: (account: string) => Effect.Effect<Disconnected, Unreachable>;
}

export class Connectors extends Context.Service<Connectors, ReadonlyArray<Connector>>()(
  "lumkin/Connectors",
) {
  static readonly layerFrom = <R>(
    ...connectors: ReadonlyArray<Effect.Effect<Connector, never, R>>
  ) => Layer.effect(Connectors, Effect.all(connectors));
}

export const accountOf = (from: typeof Disconnecting.Type) =>
  "account" in from ? from.account : "provider" in from ? from.provider : "";

export const unlessOperator = (why: string) =>
  Effect.map(Effect.orDie(isOperator), (operator) => (operator ? Option.none() : Option.some(why)));

export const connectorInstructions = Effect.gen(function* () {
  const found = yield* Effect.forEach(
    yield* Connectors,
    ({ instructions }) => instructions ?? Effect.succeed([]),
  );

  return found.flat();
});

export const connections = Effect.gen(function* () {
  const found = yield* Effect.forEach(
    yield* Connectors,
    ({ status }) => status ?? Effect.succeed([]),
  );

  return found.flat();
});
