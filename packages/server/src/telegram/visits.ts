import { createHmac, timingSafeEqual } from "node:crypto";

import { Clock, Duration, Effect, Option, Redacted, Schema } from "effect";
import { HttpServerRequest } from "effect/http";

import { TelegramCookie } from "@lumkin/api/login.ts";
import { Telegram } from "#telegram/telegram.ts";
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

const Visit = Schema.Struct({
  auth_date: Schema.NumberFromString.check(Schema.isInt()),
  user: Schema.fromJsonString(Schema.Struct({ id: Schema.Int, first_name: Schema.String })),
});

export type Account = {
  readonly provider: string;
  readonly externalId: string;
  readonly name: string;
};

export type Visitor =
  | { readonly type: "member"; readonly id: string }
  | { readonly type: "guest"; readonly account: Account };

const hmac = (key: string | Buffer, text: string) =>
  createHmac("sha256", key).update(text).digest();

const isSignedWith = (token: Redacted.Redacted<string>, fields: URLSearchParams) => {
  const lines = [...fields]
    .filter(([name]) => name !== "hash")
    .toSorted(([one], [other]) => (one < other ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`);
  const expected = hmac(hmac("WebAppData", Redacted.value(token)), lines.join("\n"));
  const given = Buffer.from(fields.get("hash") ?? "", "hex");

  return given.length === expected.length && timingSafeEqual(given, expected);
};

const accountWith = Effect.fnUntraced(function* (signed: string) {
  const fields = new URLSearchParams(signed);
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);

  if (!Option.exists(bot, ({ token }) => isSignedWith(token, fields))) {
    return Option.none();
  }
  const visit = Schema.decodeUnknownOption(Visit)(Object.fromEntries(fields));
  const now = yield* Clock.currentTimeMillis;

  if (Option.isNone(visit) || visit.value.auth_date * 1000 + Duration.toMillis(visitLasts) <= now) {
    return Option.none();
  }
  const { id, first_name: name } = visit.value.user;

  return Option.some<Account>({ provider: "telegram", externalId: String(id), name });
});

export const visitorWith = Effect.fn("telegram.visitorWith")(function* (signed: string) {
  const account = yield* accountWith(signed);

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
  const signed = (yield* HttpServerRequest.HttpServerRequest).cookies[TelegramCookie.key];

  if (Option.isSome(member)) {
    return Option.some<Visitor>({ type: "member", id: member.value });
  }
  return signed === undefined ? Option.none<Visitor>() : yield* Effect.orDie(visitorWith(signed));
});
