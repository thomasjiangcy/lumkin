import { Context, Data, Effect, Layer, Option } from "effect";

import type { Connection as Shown, ConnectionKind, Disconnecting } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import type { Sections } from "#prompt/sections.ts";

export const howToAllow =
  "They can allow it by connecting the account again with settings__connect, and ticking it on the page that opens.";

export class Unreachable extends Data.TaggedError("Unreachable") {}

export interface Disconnected {
  readonly result: string;
  readonly afterwards?: Effect.Effect<void>;
}

type WithFacts<Known> = Known extends { readonly kind: infer Kind }
  ? Known & Extract<typeof Disconnecting.Type, { readonly kind: Kind }>
  : never;

export type Connection = WithFacts<typeof Shown.Type> & { readonly paired?: boolean };

export interface Connector {
  readonly name: typeof ConnectionKind.Type;
  readonly about: string;
  readonly blockedReason?: Effect.Effect<Option.Option<string>>;
  readonly instructions?: Effect.Effect<Sections>;
  readonly connections?: Effect.Effect<ReadonlyArray<Connection>>;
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

export const pairedConnections = Effect.gen(function* () {
  const found = yield* Effect.forEach(
    yield* Connectors,
    ({ connections }) => connections ?? Effect.succeed([]),
  );

  return found.flat().filter(({ paired }) => paired !== false);
});
