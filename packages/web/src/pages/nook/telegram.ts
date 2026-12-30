import { Effect, Result } from "effect";
import { Base64Url } from "effect/encoding";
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

export const startedAt = (search: string) =>
  Base64Url.decodeString(new URLSearchParams(search).get("tgWebAppStartParam") ?? "").pipe(
    Result.match({ onFailure: () => "", onSuccess: (nook) => `/nooks/${nook}` }),
  );

export const startVisit = Effect.fnUntraced(function* (hash: string, nook: string) {
  const signed = new URLSearchParams(hash.slice(1)).get("tgWebAppData");

  if (signed === null) {
    return "unknown" as const;
  }
  const { telegramVisits } = yield* HttpApiClient.make(LumkinApi);

  return yield* telegramVisits.start({ payload: { signed, nook } }).pipe(
    Effect.map(({ guest }) =>
      !isFramed() ? ("started" as const) : guest ? ("needs-app" as const) : ("unknown" as const),
    ),
    Effect.catchTag("Forbidden", () => Effect.succeed("stranger" as const)),
    Effect.retry({ times: 2 }),
    Effect.orElseSucceed(() => "unknown" as const),
  );
});
