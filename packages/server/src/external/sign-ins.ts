import { Effect, Option } from "effect";

import {
  answeredQuestions,
  openQuestions,
  recordClosed,
  recordQuestion,
} from "#login/new-sign-ins.ts";
import { Member } from "#member/member.ts";
import { ownersWords } from "#words.ts";
import { noteOnce, sayOnce } from "#thread/own-messages.ts";
import { plainText } from "./card.ts";
import { answeredSignInCard, newSignInCard } from "./cards.ts";
import type { Channel } from "./channel.ts";
import { type Paired, redraw, sendAndRecord } from "./sending.ts";
import { threadFor } from "./threads.ts";

const signInNotes = {
  confirmed: "They said the new sign-in was them.",
  ended: "The new sign-in was signed out.",
} as const;

export const askAboutSignIns = Effect.fn("external.askAboutSignIns")(function* (
  channel: Channel,
  { account, pairedAt }: Paired,
) {
  const { id: memberId } = yield* Member;
  const words = yield* ownersWords;

  const { provider } = channel;

  for (const { id, device, messageId } of yield* openQuestions(memberId, provider, pairedAt)) {
    const card = newSignInCard(words, id, device);

    if (messageId === null) {
      const sent = yield* sendAndRecord(
        channel,
        account,
        channel.sendCard({ externalId: account }, card),
        (sentAs) => recordQuestion(id, provider, account, sentAs),
      );

      if (Option.isNone(sent)) {
        return;
      }
    }
    const { threadId } = yield* threadFor(provider, account, "private");

    yield* sayOnce(`sign-in:${id}`, threadId, plainText(card), { kind: "sign-in", id });
  }
  for (const { id, answer, device, externalId, messageId } of yield* answeredQuestions(
    memberId,
    provider,
    pairedAt,
  )) {
    const card = answeredSignInCard(words, answer, device);
    const closed = yield* redraw(
      channel,
      externalId,
      messageId,
      channel.redrawCard(externalId, messageId, card),
    );

    if (Option.isSome(closed)) {
      const { threadId } = yield* threadFor(provider, externalId, "private");

      yield* noteOnce(`sign-in-answered:${id}`, threadId, id, signInNotes[answer]);
      yield* recordClosed(id);
    }
  }
});
