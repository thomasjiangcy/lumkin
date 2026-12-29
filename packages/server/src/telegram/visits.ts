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
  user: Schema.fromJsonString(Schema.Struct({ id: Schema.Int })),
});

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

export const visitorWith = Effect.fn("telegram.visitorWith")(function* (signed: string) {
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
  return yield* accountOwner("telegram", String(visit.value.user.id));
});

export const whoOpensNooks = Effect.gen(function* () {
  const member = yield* signedIn;
  const signed = (yield* HttpServerRequest.HttpServerRequest).cookies[TelegramCookie.key];

  return Option.isSome(member) || signed === undefined
    ? member
    : yield* Effect.orDie(visitorWith(signed));
});
