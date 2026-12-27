import { Check, Copy, UserPlus } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { DateTime, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, declineAsk, Lapses, Loading } from "./ask.ts";
import { locale, words } from "#words.ts";

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

export const InviteAskMessage = UiSchema.TaggedEnum({
  SucceededGetInviteLink: Link.fields,
  FailedGetInviteLink: {},
  RequestedLink: {},
  RequestedCopy: {},
  SucceededCopyLink: {},
  RequestedCancel: {},
  SucceededCancelInvite: {},
  FailedCancelInvite: {},
});

const card = { thread: ThreadId, toolCallId: Schema.String };

export class GetInviteLink extends Command.Service<GetInviteLink>()("thread/GetInviteLink", {
  args: card,
  success: InviteAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, toolCallId }) =>
        lumkin.invites.link({ params: { id: thread, toolCallId } }).pipe(
          Effect.match({
            onSuccess: (link) => InviteAskMessage.SucceededGetInviteLink(link),
            onFailure: () => InviteAskMessage.FailedGetInviteLink(),
          }),
        );
    }),
  );
}

export class CopyLink extends Command.Service<CopyLink>()("thread/CopyLink", {
  args: { url: Schema.String },
  success: InviteAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ url }) =>
      Effect.promise(() => navigator.clipboard.writeText(url)).pipe(
        Effect.as(InviteAskMessage.SucceededCopyLink()),
      ),
    ),
  );
}

export class CancelInvite extends Command.Service<CancelInvite>()("thread/CancelInvite", {
  args: card,
  success: InviteAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => InviteAskMessage.SucceededCancelInvite(),
              onFailure: () => InviteAskMessage.FailedCancelInvite(),
            }),
          ),
    ),
  );
}

const day = (time: number) =>
  DateTime.formatLocal(DateTime.makeUnsafe(time), { locale, day: "numeric", month: "long" });

export const InviteAskNoDeps = Html.component({
  name: "InviteAsk",
  props: Schema.Struct({ id: Schema.String, ...card, name: Schema.String }),
  model: Schema.Struct({
    link: Schema.NullOr(Link),
    getting: Schema.Boolean,
    copied: Schema.Boolean,
    cancelling: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: InviteAskMessage,
}).make({
  init: ($) =>
    $.set({ link: null, getting: true, copied: false, cancelling: false, failed: false }).run(
      GetInviteLink.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
    ),
  update: {
    SucceededGetInviteLink: ($, { url, expiresAt }) =>
      $.evolve({ link: { url, expiresAt }, getting: false, copied: false, failed: false }),
    FailedGetInviteLink: ($) => $.evolve({ getting: false, failed: true }),
    RequestedLink: ($) =>
      $.model.getting
        ? $.model
        : $.evolve({ getting: true }).run(
            GetInviteLink.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    RequestedCopy: ($) =>
      $.model.link === null ? $.model : $.run(CopyLink.make({ url: $.model.link.url })),
    SucceededCopyLink: ($) => $.evolve({ copied: true }),
    RequestedCancel: ($) =>
      $.model.cancelling
        ? $.model
        : $.evolve({ cancelling: true, failed: false }).run(
            CancelInvite.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededCancelInvite: ($) => $.evolve({ cancelling: false }),
    FailedCancelInvite: ($) => $.evolve({ cancelling: false, failed: true }),
  },
  view: (h, model) => {
    const title = `${h.props.id}-title`;
    const { link } = model;

    if (link === null && !model.failed) {
      return Loading(h);
    }

    return h.div
      .class("ask", "copy-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, UserPlus), title: words.cardsInvite({ name: h.props.name }) },
          model.failed
            ? AskFlag(h, words.cardsUnanswered)
            : link !== null &&
                h.p.class("ask-facts").children(words.inviteCardSend({ day: day(link.expiresAt) })),
        ),
        link !== null &&
          h.button
            .key(link.url)
            .class("command")
            .attrs({
              type: "button",
              "aria-label": model.copied ? words.buttonsCopied : words.inviteCardCopy,
            })
            .on("click", InviteAskMessage.RequestedCopy())
            .onMount(
              Lapses({ expiresAt: link.expiresAt }).pipe(
                Mount.map(() => InviteAskMessage.RequestedLink()),
              ),
            )
            .children(
              h.code.children(link.url),
              h.span
                .class("copy", model.copied && "copied")
                .children(Icon(h, model.copied ? Check : Copy)),
            ),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(model.cancelling)
            .on("click", InviteAskMessage.RequestedCancel())
            .children(model.cancelling ? words.buttonsCancelling : words.inviteCardCancel),
          model.failed &&
            link === null &&
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(model.getting)
              .on("click", InviteAskMessage.RequestedLink())
              .children(model.getting ? words.buttonsTrying : words.buttonsTryAgain),
        ),
      );
  },
});

export const InviteAsk = InviteAskNoDeps.pipe(
  Component.provide([GetInviteLink.layer, CopyLink.layer, CancelInvite.layer]),
);
