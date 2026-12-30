import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Linking, WhatsAppStatus } from "@lumkin/api/connections/whatsapp.ts";
import { around, gap } from "@lumkin/words/around.ts";
import { WhatsAppMark } from "#components/logos.ts";
import { QrCode } from "#components/qr-code.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";
import {
  AskFlag,
  AskHead,
  Connected,
  DeclineAsk,
  Lapses,
  Loading,
  NotNow,
  Out,
  Unread,
} from "./ask.ts";
import { LinkWhatsApp } from "./link-whatsapp.ts";

const unofficialApps = "https://faq.whatsapp.com/1217634902127718";

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

const Failure = Schema.Literals(["expired", "needs-passkey", "unavailable", "failed"]);

export const WhatsAppAskMessage = UiSchema.TaggedEnum({
  SucceededReadWhatsAppStatus: WhatsAppStatus.fields,
  FailedReadWhatsAppStatus: {},
  RequestedRead: {},
  RequestedLink: {},
  Linked: { step: Linking },
  SucceededPairWhatsApp: Link.fields,
  FailedPairWhatsApp: {},
  RequestedPair: {},
  OpenedWhatsApp: {},
  LinkLapsed: {},
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
  RequestedCancel: {},
});

export const WhatsAppAskEvents = UiSchema.TaggedEnum({ Cancelled: {} });

export class ReadWhatsAppStatus extends Command.Service<ReadWhatsAppStatus>()(
  "thread/ReadWhatsAppStatus",
  { args: {}, success: WhatsAppAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      ({ whatsapp }) =>
        () =>
          whatsapp.status().pipe(
            Effect.match({
              onSuccess: (status) => WhatsAppAskMessage.SucceededReadWhatsAppStatus(status),
              onFailure: () => WhatsAppAskMessage.FailedReadWhatsAppStatus(),
            }),
          ),
    ),
  );
}

export class PairWhatsApp extends Command.Service<PairWhatsApp>()("thread/PairWhatsApp", {
  args: {},
  success: WhatsAppAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      ({ whatsapp }) =>
        () =>
          whatsapp.pair().pipe(
            Effect.match({
              onSuccess: ({ link, expiresAt }) =>
                WhatsAppAskMessage.SucceededPairWhatsApp({ url: link, expiresAt }),
              onFailure: () => WhatsAppAskMessage.FailedPairWhatsApp(),
            }),
          ),
    ),
  );
}

const linking = (attempt: number) =>
  Subscription.make("linking", attempt, () =>
    Stream.unwrap(Effect.map(LinkWhatsApp, ({ steps }) => steps)).pipe(
      Stream.map((step) => WhatsAppAskMessage.Linked({ step })),
    ),
  );

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  expired: words.whatsappCardExpired,
  "needs-passkey": words.whatsappCardNeedsPasskey,
  unavailable: words.cardsDidNotAnswer({ service: words.servicesWhatsapp }),
  failed: words.cardsFailed,
};

export const WhatsAppAskNoDeps = Html.component({
  name: "WhatsAppAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.NullOr(Schema.String),
    reconnecting: Schema.Boolean,
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "risk", "linking", "pairing", "done"]),
    replacing: Schema.NullOr(Schema.String),
    attempt: Schema.Int,
    qr: Schema.NullOr(Schema.String),
    link: Schema.NullOr(Link),
    opened: Schema.Boolean,
    expired: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: WhatsAppAskMessage,
  events: WhatsAppAskEvents,
}).make({
  init: ($) =>
    $.set({
      step: "loading",
      replacing: null,
      attempt: 0,
      qr: null,
      link: null,
      opened: false,
      expired: false,
      declining: false,
      failure: null,
    }).run(ReadWhatsAppStatus.make({})),
  subscriptions: ({ model }) =>
    model.step === "linking" && model.failure === null ? [linking(model.attempt)] : [],
  update: {
    SucceededReadWhatsAppStatus: ($, { number, paired }) =>
      number === null || paired
        ? $.evolve({ step: "risk", replacing: number })
        : $.evolve({ step: "pairing" }).run(PairWhatsApp.make({})),
    FailedReadWhatsAppStatus: ($) => $.evolve({ step: "unread" }),
    RequestedRead: ($) => $.evolve({ step: "retrying" }).run(ReadWhatsAppStatus.make({})),
    RequestedLink: ($) =>
      $.evolve({ step: "linking", attempt: $.model.attempt + 1, qr: null, failure: null }),
    Linked: ($, { step }) => {
      switch (step.type) {
        case "starting":
          return $.model;
        case "code":
          return $.evolve({ qr: step.qr });
        case "failed":
          return $.evolve({ qr: null, failure: step.why });
        case "linked":
          return step.paired
            ? $.evolve({ step: "done", qr: null })
            : $.evolve({ step: "pairing", qr: null }).run(PairWhatsApp.make({}));
      }
    },
    SucceededPairWhatsApp: ($, link) => $.evolve({ link, failure: null }),
    FailedPairWhatsApp: ($) => $.evolve({ failure: "failed" }),
    RequestedPair: ($) => $.evolve({ failure: null }).run(PairWhatsApp.make({})),
    OpenedWhatsApp: ($) => $.evolve({ opened: true, expired: false }),
    LinkLapsed: ($) =>
      $.evolve({ link: null, opened: false, expired: $.model.opened }).run(PairWhatsApp.make({})),
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining || toolCallId === null
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsk.make({ thread, toolCallId }).pipe(
              Command.map((declined) => WhatsAppAskMessage.FinishedDecline({ declined })),
            ),
          );
    },
    FinishedDecline: ($, { declined }) =>
      declined ? $.evolve({ declining: false }) : $.evolve({ declining: false, failure: "failed" }),
    RequestedCancel: ($) => $.emit(WhatsAppAskEvents.Cancelled()),
  },
  view: (h, model) => {
    const id = `${h.props.id}-title`;
    const mark = WhatsAppMark(h);
    const flag = AskFlag(
      h,
      model.expired
        ? words.whatsappCardLinkExpired
        : model.failure === null
          ? null
          : failureWords[model.failure],
    );
    const notNow = h.props.reconnecting
      ? NotNow(h, {
          label: words.buttonsCancel,
          disabled: false,
          declining: false,
          click: WhatsAppAskMessage.RequestedCancel(),
        })
      : NotNow(h, {
          disabled: model.declining,
          declining: model.declining,
          click: WhatsAppAskMessage.RequestedDecline(),
        });
    const card = h.div.class("ask", "whatsapp-ask", "paper").attrs({ "aria-labelledby": id });
    const said = (text: string) => h.p.class("ask-facts").children(text);
    const next = (label: string, click: typeof WhatsAppAskMessage.Type | null) =>
      h.button
        .class("button", "primary")
        .attr("type", "button")
        .disabled(click === null || model.declining)
        .on("click", click ?? WhatsAppAskMessage.RequestedLink())
        .children(label);

    switch (model.step) {
      case "loading":
        return Loading(h);
      case "unread":
      case "retrying":
        return Unread(h, {
          id,
          mark,
          title: words.cardsConnect({ name: words.servicesWhatsapp }),
          retrying: model.step === "retrying",
          retry: WhatsAppAskMessage.RequestedRead(),
          notNow,
        });
      case "risk":
        return card.children(
          AskHead(
            h,
            {
              id,
              mark,
              title:
                model.replacing === null
                  ? words.cardsConnect({ name: words.servicesWhatsapp })
                  : words.whatsappCardReplace,
            },
            model.replacing !== null &&
              said(words.whatsappCardCurrent({ number: model.replacing })),
            h.p
              .class("ask-facts")
              .children(
                ...around(
                  words.whatsappCardOwnNumber({ what: gap }),
                  Out(h, unofficialApps, words.whatsappCardUnofficialApps),
                ),
              ),
            flag,
          ),
          h.div
            .class("ask-actions")
            .children(notNow, next(words.buttonsContinue, WhatsAppAskMessage.RequestedLink())),
        );
      case "linking":
        return card.children(
          AskHead(
            h,
            { id, mark, title: words.whatsappCardLinkTitle },
            model.failure === null ? said(words.whatsappCardScan) : flag,
          ),
          model.failure === null &&
            h.div
              .class("qr")
              .attr("aria-busy", String(model.qr === null))
              .children(model.qr !== null && QrCode(h, model.qr, words.whatsappCardCode)),
          h.div
            .class("ask-actions")
            .children(
              notNow,
              model.failure !== null &&
                next(words.buttonsTryAgain, WhatsAppAskMessage.RequestedLink()),
            ),
        );
      case "pairing":
        return card.children(
          AskHead(
            h,
            { id, mark, title: words.whatsappCardPair },
            said(words.whatsappCardSendToPair),
            flag,
          ),
          (model.link === null
            ? h.div.key("no-link").class("ask-actions")
            : h.div
                .key(model.link.url)
                .class("ask-actions")
                .onMount(
                  Lapses({ expiresAt: model.link.expiresAt }).pipe(
                    Mount.map(() => WhatsAppAskMessage.LinkLapsed()),
                  ),
                )
          ).children(
            notNow,
            model.link !== null
              ? h.a
                  .class("button", "primary")
                  .attrs({ href: model.link.url, target: "_blank", rel: "noreferrer" })
                  .on("click", WhatsAppAskMessage.OpenedWhatsApp())
                  .children(
                    model.opened
                      ? words.buttonsOpenAgain({ name: words.servicesWhatsapp })
                      : words.buttonsOpen({ name: words.servicesWhatsapp }),
                  )
              : model.failure === null
                ? next(words.buttonsOpen({ name: words.servicesWhatsapp }), null)
                : next(words.buttonsTryAgain, WhatsAppAskMessage.RequestedPair()),
          ),
        );
      case "done":
        return card.children(
          AskHead(h, { id, mark, title: words.cardsConnect({ name: words.servicesWhatsapp }) }),
          Connected(h),
        );
    }
  },
});

export const WhatsAppAsk = WhatsAppAskNoDeps.pipe(
  Component.provide([
    ReadWhatsAppStatus.layer,
    PairWhatsApp.layer,
    DeclineAsk.layer,
    LinkWhatsApp.layer,
  ]),
);
