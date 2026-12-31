import { ArrowUpRight } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { googleDriveFacts } from "@lumkin/words/questions.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark } from "#components/logos.ts";
import { AskFlag, AskHead, DeclineAsk, NotNow } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

export const GoogleDriveAskMessage = UiSchema.TaggedEnum({
  RequestedTurnOn: {},
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

export const GoogleDriveAskNoDeps = Html.component({
  name: "GoogleDriveAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    page: Schema.String,
    neededBy: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    opened: Schema.Boolean,
    declining: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: GoogleDriveAskMessage,
}).make({
  init: () => ({ opened: false, declining: false, failed: false }),
  update: {
    RequestedTurnOn: ($) => $.evolve({ opened: true, failed: false }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }).pipe(
              Command.map((declined) => GoogleDriveAskMessage.FinishedDecline({ declined })),
            ),
          ),
    FinishedDecline: ($, { declined }) => $.evolve({ declining: false, failed: !declined }),
  },
  view: (h, { opened, declining, failed }) => {
    const title = `${h.props.id}-title`;

    return h.div
      .class("ask", "paper")
      .attrs({ role: "group", "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: GoogleMark(h), title: words.googleDriveCardTitle },
          h.p
            .class("ask-facts")
            .children(
              opened ? words.googleDriveCardFinish : googleDriveFacts(words, h.props.neededBy),
            ),
          AskFlag(h, failed ? words.cardsFailed : null),
        ),
        h.div.class("ask-actions").children(
          NotNow(h, {
            disabled: declining,
            declining,
            click: GoogleDriveAskMessage.RequestedDecline(),
          }),
          h.a
            .class("button", opened ? "ask-open" : "primary", "opens")
            .attrs({ href: h.props.page, target: "_blank", rel: "noreferrer" })
            .on("click", GoogleDriveAskMessage.RequestedTurnOn())
            .children(
              opened ? words.buttonsOpenAgain({ name: words.servicesGoogle }) : words.buttonsTurnOn,
              Icon(h, ArrowUpRight).class("external"),
            ),
        ),
      );
  },
});

export const GoogleDriveAsk = GoogleDriveAskNoDeps.pipe(Component.provide([DeclineAsk.layer]));
