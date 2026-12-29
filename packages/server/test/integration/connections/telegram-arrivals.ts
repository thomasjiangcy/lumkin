import { Effect, Option, Redacted } from "effect";

import { Telegram, type Update } from "#connections/telegram.ts";
import type { Arrival } from "#external/channel.ts";
import { answer as answerIn } from "#external/listening.ts";
import { received as receivedIn } from "#external/messages.ts";
import { arrivedIn } from "#telegram/arrived.ts";
import { channelThrough } from "#telegram/channel.ts";

const channelOf = (username: string) =>
  Effect.map(Telegram, (telegram) =>
    channelThrough(telegram, { token: Redacted.make("123:fake"), username, refused: false }),
  );

export const answer = Effect.fnUntraced(function* (username: string, update: Update) {
  const arrived = arrivedIn(username, update);

  return Option.isNone(arrived)
    ? Option.none()
    : yield* answerIn(yield* channelOf(username), arrived.value);
});

const isMessage = (arrived: { readonly kind: string }): arrived is Arrival =>
  arrived.kind === "message";

export const received = Effect.fnUntraced(function* (username: string, update: Update) {
  const arrival = Option.getOrThrow(Option.filter(arrivedIn(username, update), isMessage));

  yield* receivedIn(yield* channelOf(username), arrival);
});
