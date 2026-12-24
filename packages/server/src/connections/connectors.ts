import { Context, Effect, Layer, Option } from "effect";

import type { ConnectionKind } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import type { Sections } from "#prompt/sections.ts";

export interface Connector {
  readonly name: typeof ConnectionKind.Type;
  readonly about: string;
  readonly blockedReason?: Effect.Effect<Option.Option<string>>;
  readonly instructions?: Effect.Effect<Sections>;
}

export class Connectors extends Context.Service<Connectors, ReadonlyArray<Connector>>()(
  "lumkin/Connectors",
) {
  static readonly layerFrom = <R>(
    ...connectors: ReadonlyArray<Effect.Effect<Connector, never, R>>
  ) => Layer.effect(Connectors, Effect.all(connectors));
}

export const unlessOperator = (why: string) =>
  Effect.map(Effect.orDie(isOperator), (operator) => (operator ? Option.none() : Option.some(why)));

export const connectorInstructions = Effect.gen(function* () {
  const found = yield* Effect.forEach(
    yield* Connectors,
    ({ instructions }) => instructions ?? Effect.succeed([]),
  );

  return found.flat();
});
