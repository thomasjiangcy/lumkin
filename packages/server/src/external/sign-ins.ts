import { Effect, Option } from "effect";

import {
  answeredQuestions,
  recordClosed,
  recordQuestion,
  unsentQuestions,
} from "#login/new-sign-ins.ts";
import { Member } from "#member/member.ts";
import { ownersWords } from "#words.ts";
import { answeredSignInCard, newSignInCard } from "./cards.ts";
import type { Channel } from "./channel.ts";
import { type Paired, persist } from "./sending.ts";

export const askAboutSignIns = Effect.fn("external.askAboutSignIns")(function* (
  channel: Channel,
  { account, pairedAt }: Paired,
) {
  const { id: memberId } = yield* Member;
  const words = yield* ownersWords;

  for (const { id, device } of yield* unsentQuestions(memberId, pairedAt)) {
    const card = newSignInCard(words, id, device);
    const sent = yield* persist(channel, account, channel.sendCard({ externalId: account }, card));

    if (Option.isNone(sent)) {
      return;
    }
    yield* recordQuestion(id, channel.provider, account, sent.value);
  }
  for (const { id, answer, device, externalId, messageId } of yield* answeredQuestions(
    memberId,
    channel.provider,
    pairedAt,
  )) {
    const card = answeredSignInCard(words, answer, device);
    const closed = yield* persist(
      channel,
      externalId,
      channel.editCard(externalId, messageId, card),
    );

    if (Option.isSome(closed)) {
      yield* recordClosed(id);
    }
  }
});
