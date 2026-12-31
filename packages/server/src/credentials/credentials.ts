import {
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Semaphore,
  Struct,
  SubscriptionRef,
} from "effect";

import { CredentialValue } from "@lumkin/api/credentials.ts";
import { EgressRules, type Rule } from "#egress/rules.ts";
import { workspaceIn } from "#environment/folders.ts";
import { Member } from "#member/member.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";
import { placeholderFor, swapping } from "./placeholders.ts";

export const Variable = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9_]{0,63}$/, {
    message: "Use capital letters, digits and underscores, like PLANNER_TOKEN",
  }),
);

export const Address = Schema.String.check(
  Schema.isPattern(/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/, {
    message: "Write only the host, like api.example.com",
  }),
);

const Credential = Schema.Struct({
  group: Schema.NullOr(Schema.String),
  variable: Variable,
  name: Schema.String,
  addresses: Schema.NonEmptyArray(Address),
});
export type Credential = typeof Credential.Type;
type Which = Pick<Credential, "group" | "variable">;

const Kept = Schema.fromJsonString(Schema.Struct({ ...Credential.fields, value: CredentialValue }));

const prefix = "credential/";
const secretFor = ({ group, variable }: Which) =>
  `${prefix}${group === null ? "own" : `group/${group}`}/${variable}`;

const ruleFor = ({ variable, addresses, value }: typeof Kept.Type): Rule => ({
  hosts: addresses,
  handlers: [swapping(variable, Redacted.make(value))],
  env: { [variable]: placeholderFor(variable) },
});

const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  const rulesFor = yield* EgressRules;
  const { folder } = yield* Member;
  const oneAtATime = yield* Semaphore.make(1);

  const read = Effect.fnUntraced(function* (secret: string) {
    const kept = yield* secrets.get(secret);

    return Option.isNone(kept)
      ? []
      : [yield* Effect.orDie(Schema.decodeEffect(Kept)(Redacted.value(kept.value)))];
  });

  const all = secrets.names.pipe(
    Effect.map((names) => names.filter((name) => name.startsWith(prefix))),
    Effect.flatMap((names) => Effect.forEach(names, read)),
    Effect.map((found) => found.flat()),
  );

  const follow = (group: string | null, kept: ReadonlyArray<typeof Kept.Type>) =>
    SubscriptionRef.set(
      rulesFor(workspaceIn(folder, group)),
      kept.filter((credential) => credential.group === group).map(ruleFor),
    );

  const changing = (group: string | null, change: Effect.Effect<void, SecretError>) =>
    oneAtATime.withPermit(
      change.pipe(
        Effect.andThen(all),
        Effect.flatMap((kept) => follow(group, kept)),
      ),
    );

  const write = (kept: typeof Kept.Type) =>
    changing(
      kept.group,
      Schema.encodeEffect(Kept)(kept).pipe(
        Effect.orDie,
        Effect.flatMap((json) => secrets.set(secretFor(kept), Redacted.make(json))),
      ),
    );

  const kept = yield* all;

  yield* Effect.forEach(new Set(kept.map(({ group }) => group)), (group) => follow(group, kept));

  return Credentials.of({
    list: Effect.map(all, (found) => found.map(Struct.omit(["value"]))),
    keep: (credential, value) => write({ ...credential, value: Redacted.value(value) }),
    sendTo: Effect.fnUntraced(function* (which, addresses) {
      const [had] = yield* read(secretFor(which));

      if (had === undefined) {
        return false;
      }
      const [first, ...others] = new Set([...had.addresses, ...addresses]);

      yield* write({ ...had, addresses: [first ?? had.addresses[0], ...others] });

      return true;
    }),
    remove: (which) => changing(which.group, secrets.remove(secretFor(which))),
  });
});

export class Credentials extends Context.Service<
  Credentials,
  {
    readonly list: Effect.Effect<ReadonlyArray<Credential>, SecretError>;
    readonly keep: (
      credential: Credential,
      value: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SecretError>;
    readonly sendTo: (
      which: Which,
      addresses: Credential["addresses"],
    ) => Effect.Effect<boolean, SecretError>;
    readonly remove: (which: Which) => Effect.Effect<void, SecretError>;
  }
>()("lumkin/credentials/Credentials") {
  static readonly layerNoDeps = Layer.effect(Credentials, make);

  static readonly layer = Credentials.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
