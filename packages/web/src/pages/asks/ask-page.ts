import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Id } from "@lumkin/api/ids.ts";

import { Flame } from "#components/flame.ts";
import { OpenAsk, ReadAsk } from "#queries/read-ask.ts";
import { AskCard } from "#thread/components/ask-card.ts";
import { words } from "#words.ts";

export const AskPageMessage = UiSchema.TaggedEnum({ ChangedAsk: {} });

const Ended = (h: Html.H<typeof AskPageMessage.Type>, title: string, note: string) =>
  h.div
    .class("ask-ended")
    .attr("role", "status")
    .children(
      h.p.class("ask-ended-title").children(title),
      h.p.class("ask-ended-note").children(note),
    );

export const AskPageNoDeps = Html.component({
  name: "AskPage",
  props: Schema.Struct({
    id: Id,
    origin: Schema.String,
    cloudflare: Schema.Boolean,
    inApp: Schema.Boolean,
  }),
  model: Schema.Struct({ last: OpenAsk }),
  message: AskPageMessage,
  queries: {
    ask: {
      query: ReadAsk,
      args: ({ props }) => ({ id: props.id }),
      onChange: () => AskPageMessage.ChangedAsk(),
    },
  },
}).make({
  init: () => ({ last: null }),
  update: {
    ChangedAsk: ($) =>
      AsyncResult.isSuccess($.queries.ask) && $.queries.ask.value !== null
        ? $.evolve({ last: $.queries.ask.value })
        : $.model,
  },
  view: (h, { last }) => {
    const result = h.queries.ask;
    const now = AsyncResult.isSuccess(result) ? result.value : undefined;
    const open = h.props.inApp ? (now ?? last ?? now) : now;

    const card =
      open === undefined
        ? null
        : open === null
          ? last !== null
            ? Ended(h, words.buttonsDone, words.cardPageCarryingOn)
            : Ended(h, words.cardPageAnswered, words.cardPageClose)
          : AskCard(h, {
              ask: open.ask,
              thread: open.thread,
              origin: h.props.origin,
              cloudflare: h.props.cloudflare,
              inApp: h.props.inApp,
            });

    return h.props.inApp
      ? h.main.class("in-app", "sheet").children(card)
      : h.main
          .class("ask-page")
          .children(
            h.div.class("ask-page-brand").children(Flame(h), h.span.children("Lumkin")),
            card,
          );
  },
});

export const AskPage = AskPageNoDeps.pipe(Component.provide([ReadAsk.layer]));
