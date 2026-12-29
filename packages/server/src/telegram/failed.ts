import { ChannelFailed } from "#external/channel.ts";
import type { MessageRefused, TelegramUnavailable, TokenRefused } from "#telegram/telegram.ts";

export type Failure = TokenRefused | TelegramUnavailable | MessageRefused;

export const whyOf = (failure: Failure) => {
  switch (failure._tag) {
    case "TokenRefused":
      return new ChannelFailed({ why: "disconnected" });
    case "TelegramUnavailable":
      return new ChannelFailed({
        why: "unavailable",
        ...(failure.retryAfter === undefined ? {} : { retryAfter: failure.retryAfter }),
      });
    case "MessageRefused":
      return new ChannelFailed({ why: failure.chatGone ? "gone" : "refused" });
  }
};
