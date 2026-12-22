import { Effect, Option } from "effect";

import { Telegram } from "#connections/telegram.ts";
import { accountOf } from "#control/telegram.ts";
import { Member } from "#member/member.ts";

export const pairedBot = Effect.gen(function* () {
  const { id } = yield* Member;
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);
  const paired = yield* accountOf(id);

  return Option.map(Option.all({ bot, paired }), ({ bot, paired }) => ({ ...bot, ...paired }));
}).pipe(Effect.orDie, Effect.withSpan("telegram.pairedBot"));
