import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { calendarChanged } from "#calendar/notices.ts";
import { noticesPath } from "./calendars.ts";

const noticed = Effect.gen(function* () {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const found = yield* calendarChanged(
    headers["x-goog-channel-id"] ?? "",
    headers["x-goog-channel-token"] ?? "",
  );

  return HttpServerResponse.empty({ status: found ? 204 : 404 });
});

export const GoogleNotices = HttpRouter.add("POST", noticesPath, noticed);
