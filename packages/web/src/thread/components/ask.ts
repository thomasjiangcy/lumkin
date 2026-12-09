import type { Html } from "@effect/ui/html";
import { Effect } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import type { ThreadId } from "#queries/read-thread.ts";

import { Arrow, Check } from "#components/icons.ts";

/** The card's title, with a way back a step before it when there is one. */
export const AskHead = <M>(
  h: Html.H<M>,
  id: string,
  title: string,
  back: M | false,
  disabled = false,
) =>
  h.div
    .class("ask-head")
    .children(
      back !== false &&
        h.button
          .class("ask-back")
          .attrs({ type: "button", "aria-label": "Back" })
          .disabled(disabled)
          .on("click", back)
          .children(Arrow(h, "M10 3.5 5.5 8 10 12.5")),
      h.p.class("ask-title").attr("id", id).children(title),
    );

export const AskFlag = <M>(h: Html.H<M>, flag: string | null) =>
  flag !== null && h.p.class("ask-flag").attr("role", "alert").children(flag);

/** Where the buttons were, once it worked. */
export const Connected = <M>(h: Html.H<M>) =>
  h.div
    .class("ask-actions")
    .children(h.span.class("connected").attr("role", "status").children(Check(h), "Connected"));

/** Goes on without what the calls asked for. One answered already counts. */
export const declineAll = Effect.map(
  HttpApiClient.make(LumkinApi),
  (lumkin) => (thread: typeof ThreadId.Type, toolCallIds: ReadonlyArray<string>) =>
    Effect.forEach(
      toolCallIds,
      (toolCallId) =>
        lumkin.threads
          .decline({ params: { id: thread, toolCallId } })
          .pipe(Effect.catchTag("NotFound", () => Effect.void)),
      { discard: true },
    ),
);
