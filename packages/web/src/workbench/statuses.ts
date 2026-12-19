import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import type { GoogleStatus, ParallelStatus, TelegramStatus } from "@lumkin/api";

export const statuses = (
  shown: {
    readonly google?: typeof GoogleStatus.Type;
    readonly telegram?: typeof TelegramStatus.Type;
    readonly parallel?: typeof ParallelStatus.Type;
  } = {},
) => {
  const answers: Readonly<Record<string, unknown>> = {
    "/connections/google": shown.google ?? { clientSaved: false, accounts: [] },
    "/connections/telegram": shown.telegram ?? { bot: null, paired: false },
    "/connections/parallel": shown.parallel ?? { ranOut: false },
  };

  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const answer = request.method === "GET" ? answers[url.pathname] : undefined;

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          answer === undefined ? new Response(null, { status: 503 }) : Response.json(answer),
        ),
      );
    }),
  );
};
