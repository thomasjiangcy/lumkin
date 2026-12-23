import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

const mark = "app.";

export const markedForApp = (state: string) => `${mark}${state}`;

export const backToAppOr = <E, R>(
  finish: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ url }) => {
    const callback = new URL(url, "http://lumkin").searchParams;
    const state = callback.get("state") ?? "";

    if (!state.startsWith(mark)) {
      return finish;
    }
    callback.set("state", state.slice(mark.length));
    return Effect.succeed(HttpServerResponse.redirect(`lumkin://google?${callback.toString()}`));
  });
