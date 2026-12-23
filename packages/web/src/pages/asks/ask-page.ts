import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Id } from "@lumkin/api/ids.ts";

import { Flame } from "#components/flame.ts";
import { ReadAsk } from "#queries/read-ask.ts";
import { AskCard } from "#thread/components/ask-card.ts";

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
  props: Schema.Struct({ id: Id, origin: Schema.String, cloudflare: Schema.Boolean }),
  model: Schema.Struct({ seen: Schema.Boolean }),
  message: AskPageMessage,
  queries: {
    ask: {
      query: ReadAsk,
      args: ({ props }) => ({ id: props.id }),
      onChange: () => AskPageMessage.ChangedAsk(),
    },
  },
}).make({
  init: () => ({ seen: false }),
  update: {
    ChangedAsk: ($) =>
      !$.model.seen && AsyncResult.isSuccess($.queries.ask) && $.queries.ask.value !== null
        ? $.evolve({ seen: true })
        : $.model,
  },
  view: (h, { seen }) => {
    const result = h.queries.ask;
    const open = AsyncResult.isSuccess(result) ? result.value : undefined;

    return h.main.class("ask-page").children(
      h.div.class("ask-page-brand").children(Flame(h), h.span.children("Lumkin")),
      open === undefined
        ? null
        : open === null
          ? seen
            ? Ended(h, "Done", "Lumkin is carrying on where you asked. You can close this page.")
            : Ended(h, "This was already answered", "You can close this page.")
          : AskCard(h, {
              ask: open.ask,
              thread: open.thread,
              origin: h.props.origin,
              cloudflare: h.props.cloudflare,
            }),
    );
  },
});

export const AskPage = AskPageNoDeps.pipe(Component.provide([ReadAsk.layer]));
