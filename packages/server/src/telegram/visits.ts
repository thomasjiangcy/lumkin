import { createHmac, timingSafeEqual } from "node:crypto";

import { Clock, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";

import { type Account, SignedAccounts, visitLasts } from "#nooks/visitors.ts";
import { Telegram } from "#telegram/telegram.ts";

const Visit = Schema.Struct({
  auth_date: Schema.NumberFromString.check(Schema.isInt()),
  user: Schema.fromJsonString(Schema.Struct({ id: Schema.Int, first_name: Schema.String })),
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

export const telegramAccounts = Layer.effect(
  SignedAccounts,
  Effect.map(Effect.context<Telegram>(), (context) => ({
    accountIn: (signed) => accountWith(signed).pipe(Effect.orDie, Effect.provide(context)),
  })),
);
