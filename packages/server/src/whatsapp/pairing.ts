import { Effect, Option } from "effect";

import { accountOf, newPairingToken } from "#control/linked.ts";
import { Member } from "#member/member.ts";
import { pairingText } from "./arrived.ts";
import { provider, WhatsApp } from "./whatsapp.ts";

export const newPairingLink = Effect.fn("whatsapp.newPairingLink")(function* (number: string) {
  const { id } = yield* Member;
  const { token, expiresAt } = yield* newPairingToken(provider, id);
  const text = encodeURIComponent(pairingText(token));

  return { link: `https://wa.me/${number.replace("+", "")}?text=${text}`, expiresAt };
});

export const pairedNumber = Effect.gen(function* () {
  const { id } = yield* Member;
  const account = yield* Effect.flatMap(WhatsApp, ({ account }) => account);
  const paired = yield* accountOf(provider, id);

  return Option.map(Option.all({ account, paired }), ({ account }) => account);
}).pipe(Effect.orDie, Effect.withSpan("whatsapp.pairedNumber"));
