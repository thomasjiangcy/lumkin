import { Context, Duration, Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";

import { VisitorCookie } from "@lumkin/api/login.ts";
import { accountOwner } from "#control/linked.ts";
import { signedIn } from "#login/sessions.ts";

export const visitLasts = Duration.days(1);

export const visitCookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  maxAge: visitLasts,
} as const;

export type Account = {
  readonly provider: string;
  readonly externalId: string;
  readonly name: string;
};

export type Visitor =
  | { readonly type: "member"; readonly id: string }
  | { readonly type: "guest"; readonly account: Account };

export class SignedAccounts extends Context.Service<
  SignedAccounts,
  { readonly accountIn: (signed: string) => Effect.Effect<Option.Option<Account>> }
>()("lumkin/nooks/SignedAccounts") {}

export const visitorWith = Effect.fn("nooks.visitorWith")(function* (signed: string) {
  const account = yield* Effect.flatMap(SignedAccounts, ({ accountIn }) => accountIn(signed));

  if (Option.isNone(account)) {
    return Option.none<Visitor>();
  }
  const member = yield* accountOwner(account.value.provider, account.value.externalId);

  return Option.some<Visitor>(
    Option.match(member, {
      onNone: () => ({ type: "guest", account: account.value }),
      onSome: (id) => ({ type: "member", id }),
    }),
  );
});

export const whoOpensNooks = Effect.gen(function* () {
  const member = yield* signedIn;
  const signed = (yield* HttpServerRequest.HttpServerRequest).cookies[VisitorCookie.key];

  if (Option.isSome(member)) {
    return Option.some<Visitor>({ type: "member", id: member.value });
  }
  return signed === undefined ? Option.none<Visitor>() : yield* Effect.orDie(visitorWith(signed));
});
