import { Effect } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

declare global {
  interface Window {
    readonly TelegramWebviewProxy?: {
      readonly postEvent: (name: string, data: string) => void;
    };
  }
}

const telegramsWebsite = "https://web.telegram.org";

const isFramed = () => window.parent !== window;

export const isInTelegram = () => isFramed() || window.TelegramWebviewProxy !== undefined;

const tellTelegram = (eventType: string, eventData: object = {}) =>
  isFramed()
    ? window.parent.postMessage(JSON.stringify({ eventType, eventData }), telegramsWebsite)
    : window.TelegramWebviewProxy?.postEvent(eventType, JSON.stringify(eventData));

export const openOutsideTelegram = (url: string) => tellTelegram("web_app_open_link", { url });

export const fillTelegram = () => {
  tellTelegram("web_app_expand");
  tellTelegram("web_app_setup_swipe_behavior", { allow_vertical_swipe: false });
};

export const startVisit = Effect.fnUntraced(function* (hash: string) {
  const signed = new URLSearchParams(hash.slice(1)).get("tgWebAppData");

  if (signed === null || isFramed()) {
    return false;
  }
  const { telegramVisits } = yield* HttpApiClient.make(LumkinApi);

  return yield* telegramVisits.start({ payload: { signed } }).pipe(
    Effect.as(true),
    Effect.catchTag("Forbidden", () => Effect.succeed(false)),
    Effect.retry({ times: 2 }),
    Effect.orElseSucceed(() => false),
  );
});
