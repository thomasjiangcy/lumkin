import { ArrowUpRight } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { PermissionProblem } from "@lumkin/api";
import { PermissionAsked } from "@lumkin/api/providers.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark } from "#components/logos.ts";
import { permissionCard, problemWords } from "#domain/asks.ts";
import { AskFlag, AskHead, declineAsk } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

export const PermissionAskMessage = UiSchema.TaggedEnum({
  RequestedAllow: {},
  RequestedDecline: {},
  SucceededDecline: {},
  FailedDecline: {},
});

export class DeclinePermission extends Command.Service<DeclinePermission>()(
  "thread/DeclinePermission",
  { args: { thread: ThreadId, toolCallId: Schema.String }, success: PermissionAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => PermissionAskMessage.SucceededDecline(),
              onFailure: () => PermissionAskMessage.FailedDecline(),
            }),
          ),
    ),
  );
}

export const PermissionAskNoDeps = Html.component({
  name: "PermissionAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    askId: Schema.String,
    asked: PermissionAsked,
    problem: Schema.NullOr(PermissionProblem),
  }),
  model: Schema.Struct({
    openedAfter: Schema.NullOr(Schema.Int),
    declining: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: PermissionAskMessage,
}).make({
  init: () => ({ openedAfter: null, declining: false, failed: false }),
  update: {
    RequestedAllow: ($) => $.evolve({ openedAfter: $.props.problem?.at ?? 0, failed: false }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclinePermission.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDecline: ($) => $.evolve({ declining: false }),
    FailedDecline: ($) => $.evolve({ declining: false, failed: true }),
  },
  view: (h, { openedAfter, declining, failed }) => {
    const { asked, askId, problem } = h.props;
    const title = `${h.props.id}-title`;
    const said = permissionCard(asked);
    const waiting = openedAfter === (problem?.at ?? 0);

    return h.div
      .class("ask", "paper")
      .attrs({ role: "group", "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: GoogleMark(h), title: said.title },
          h.p
            .class("ask-facts")
            .children(waiting ? words.permissionCardFinishAtGoogle : said.facts),
          AskFlag(
            h,
            failed
              ? words.cardsFailed
              : problem === null || waiting
                ? null
                : problemWords(problem, asked.account),
          ),
        ),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(declining)
            .on("click", PermissionAskMessage.RequestedDecline())
            .children(declining ? words.buttonsSkipping : words.buttonsNotNow),
          h.a
            .class("button", waiting ? "ask-open" : "primary", "opens")
            .attrs({
              href: `/connections/google/start?ask=${askId}`,
              target: "_blank",
              rel: "noreferrer",
            })
            .on("click", PermissionAskMessage.RequestedAllow())
            .children(
              waiting ? words.buttonsOpenAgain({ name: words.servicesGoogle }) : words.buttonsAllow,
              Icon(h, ArrowUpRight).class("external"),
            ),
        ),
      );
  },
});

export const PermissionAsk = PermissionAskNoDeps.pipe(Component.provide([DeclinePermission.layer]));
