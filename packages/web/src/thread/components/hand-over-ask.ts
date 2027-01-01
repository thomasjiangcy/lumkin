import { AppWindow } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";
import { AskFlag, AskHead, DeclineAsk, NotNow } from "./ask.ts";

export const HandOverAskMessage = UiSchema.TaggedEnum({
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

export const HandOverAskNoDeps = Html.component({
  name: "HandOverAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    title: Schema.String,
    reason: Schema.String,
  }),
  model: Schema.Struct({ declining: Schema.Boolean, failed: Schema.Boolean }),
  message: HandOverAskMessage,
}).make({
  init: () => ({ declining: false, failed: false }),
  update: {
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }).pipe(
              Command.map((declined) => HandOverAskMessage.FinishedDecline({ declined })),
            ),
          ),
    FinishedDecline: ($, { declined }) => $.evolve({ declining: false, failed: !declined }),
  },
  view: (h, { declining, failed }) => {
    const { id, thread, title, reason } = h.props;

    return h.div
      .class("ask", "paper")
      .attrs({ role: "group", "aria-labelledby": `${id}-title` })
      .children(
        AskHead(
          h,
          { id: `${id}-title`, mark: Icon(h, AppWindow), title },
          h.p.class("ask-facts").children(reason),
          AskFlag(h, failed ? words.cardsFailed : null),
        ),
        h.div.class("ask-actions").children(
          NotNow(h, {
            disabled: declining,
            declining,
            click: HandOverAskMessage.RequestedDecline(),
          }),
          h.a
            .class("button", "primary")
            .attr("href", `/live/${thread}`)
            .children(words.buttonsOpenPage),
        ),
      );
  },
});

export const HandOverAsk = HandOverAskNoDeps.pipe(Component.provide([DeclineAsk.layer]));
