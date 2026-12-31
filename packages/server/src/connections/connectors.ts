import { Context, Data, Effect, Layer, Option, type Stream } from "effect";

import type { Connection as Shown, ConnectionKind, Disconnecting } from "@lumkin/api";
import type { Permission } from "@lumkin/api/providers.ts";
import type { Words } from "@lumkin/words/en.ts";
import { isOperator } from "#control/members.ts";
import type { Asking } from "#thread/asks.ts";
import type { Sections } from "#prompt/sections.ts";

export const howToAllow = "Ask them with settings__request_permission.";

export class Unreachable extends Data.TaggedError("Unreachable") {}

export interface Disconnected {
  readonly result: string;
  readonly afterwards?: Effect.Effect<void>;
}

export interface BeforeAllowing {
  readonly asking: Asking;
  readonly result?: string;
}

export interface Stopped {
  readonly key: string;
  readonly text: (words: Words, page: string) => string;
}

export interface Stopping {
  readonly stopped: Effect.Effect<ReadonlyArray<Stopped>>;
  readonly changes: Stream.Stream<void>;
}

type WithFacts<Known> = Known extends { readonly kind: infer Kind }
  ? Known & Extract<typeof Disconnecting.Type, { readonly kind: Kind }>
  : never;

type NeverShown = Extract<typeof Disconnecting.Type, { readonly kind: "backups" }> & {
  readonly paired: false;
};

export type Connection =
  | (WithFacts<typeof Shown.Type> & { readonly paired?: boolean })
  | NeverShown;

export interface Connector {
  readonly name: typeof ConnectionKind.Type;
  readonly about: string;
  readonly brings?: ReadonlyArray<"email" | "calendar" | "phone">;
  readonly blockedReason?: Effect.Effect<Option.Option<string>>;
  readonly instructions?: Effect.Effect<Sections>;
  readonly connections?: Effect.Effect<ReadonlyArray<Connection>>;
  readonly stopping?: Stopping;
  readonly permissions?: (
    account: string,
  ) => Effect.Effect<Option.Option<ReadonlyArray<typeof Permission.Type>>>;
  readonly beforeAllowing?: (
    account: string,
    permission: typeof Permission.Type,
  ) => Effect.Effect<Option.Option<BeforeAllowing>>;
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

  return found.flat().flatMap((each) => (each.paired === false ? [] : [each]));
});
