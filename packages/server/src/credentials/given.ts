import { Data, Effect, Option, Redacted, Schema } from "effect";

import {
  type CredentialsAsked,
  CredentialValue,
  type CredentialValues,
} from "@lumkin/api/credentials.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, credentialsAsked } from "#thread/asks.ts";
import { Address, Credentials } from "./credentials.ts";

export class NotGiven extends Data.TaggedError("NotGiven") {}

type One = (typeof CredentialsAsked.Type)["credentials"][number];

const listed = new Intl.ListFormat("en");

export const howToUse = ({
  variable,
  addresses,
}: {
  readonly variable: string;
  readonly addresses: ReadonlyArray<string>;
}) =>
  `$${variable} holds a stand-in for it in workspace__shell. Put that in a header, the way the service wants it, and the real one takes its place in HTTPS requests to ${listed.format(addresses)}. It isn't replaced in an address or a body, or anywhere else.`;

const said = (credential: One) =>
  credential.asksFor === "value"
    ? `The owner gave you ${credential.name}. ${howToUse(credential)}`
    : `The owner lets you send ${credential.name} to ${listed.format(credential.addresses)} too.`;

const missing = ({ name }: One) =>
  `You no longer have ${name}, so it can't be sent anywhere. Ask for it again.`;

const decodeAddresses = Schema.decodeEffect(Schema.NonEmptyArray(Address));

const valueIn = Effect.fnUntraced(function* (
  values: typeof CredentialValues.Type,
  { variable }: One,
) {
  const given = Object.hasOwn(values, variable) ? values[variable] : undefined;

  if (given === undefined) {
    return yield* new NotGiven();
  }
  return yield* Schema.decodeEffect(CredentialValue)(Redacted.value(given)).pipe(
    Effect.map(Redacted.make),
    Effect.mapError(() => new NotGiven()),
  );
});

export const give = Effect.fn("credentials.give")(function* (
  threadId: string,
  toolCallId: string,
  values: typeof CredentialValues.Type,
) {
  const { keep, sendTo } = yield* Credentials;
  const asked = yield* credentialsAsked(threadId, toolCallId);

  if (Option.isNone(asked)) {
    return false;
  }
  const { credentials, group } = asked.value;
  const given = yield* Effect.forEach(
    [...credentials],
    Effect.fnUntraced(function* (credential: One) {
      return credential.asksFor === "value" ? yield* valueIn(values, credential) : undefined;
    }),
  );
  const results = yield* Effect.forEach(
    [...credentials],
    Effect.fnUntraced(function* (credential: One, index: number) {
      const { variable, name } = credential;
      const which = { group: group?.id ?? null, variable };
      const addresses = yield* Effect.orDie(decodeAddresses(credential.addresses));
      const value = given[index];

      if (value === undefined) {
        return (yield* sendTo(which, addresses)) ? said(credential) : missing(credential);
      }
      yield* keep({ ...which, name, addresses }, value);

      return said(credential);
    }),
  );

  yield* acceptAsk(threadId, toolCallId, results.join("\n"), {
    kind: "credentials",
    names: credentials.map(({ name }) => name),
  });
  yield* carryOn(threadId);

  return true;
});
