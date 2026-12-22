import { Effect, Option } from "effect";

import { Telegram } from "#connections/telegram.ts";
import { accountOf, newPairingToken } from "#control/linked.ts";
import { Member } from "#member/member.ts";

export const newPairingLink = Effect.fn("telegram.newPairingLink")(function* (username: string) {
  const { id } = yield* Member;
  const { token, expiresAt } = yield* newPairingToken("telegram", id);

  return { username, link: `https://t.me/${username}?start=${token}`, expiresAt };
});

export const pairedBot = Effect.gen(function* () {
  const { id } = yield* Member;
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);
  const paired = yield* accountOf("telegram", id);

  return Option.map(Option.all({ bot, paired }), ({ bot, paired }) => ({ ...bot, ...paired }));
}).pipe(Effect.orDie, Effect.withSpan("telegram.pairedBot"));
