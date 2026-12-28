import { ArrowUpRight, Bell } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { around, gap } from "@lumkin/words/around.ts";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, Connected, DeclineAsk, NotNow } from "./ask.ts";
import { words } from "#words.ts";

const Failure = Schema.Literals(["wrong-file", "refused", "no-phone", "unavailable", "failed"]);

export const NotificationsAskMessage = UiSchema.TaggedEnum({
  PickedFile: { file: Schema.instanceOf(File) },
  SucceededConnectApplePush: {},
  FailedConnectApplePush: { failure: Failure },
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

export const NotificationsAskEvents = UiSchema.TaggedEnum({ Connected: {} });

const keyIdIn = (fileName: string) => /^AuthKey_([A-Z0-9]{10})\b.*\.p8$/.exec(fileName)?.[1];

export class ConnectApplePush extends Command.Service<ConnectApplePush>()(
  "thread/ConnectApplePush",
  { args: { file: Schema.instanceOf(File) }, success: NotificationsAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const failed = (failure: typeof Failure.Type) =>
        Effect.succeed(NotificationsAskMessage.FailedConnectApplePush({ failure }));

      return Effect.fnUntraced(
        function* ({ file }) {
          const id = keyIdIn(file.name);
          const key = yield* Effect.tryPromise(() => file.text());

          if (id === undefined || !key.startsWith("-----BEGIN PRIVATE KEY-----")) {
            return yield* failed("wrong-file");
          }
          yield* lumkin.applePush.connect({ payload: { id, key: Redacted.make(key) } });

          return NotificationsAskMessage.SucceededConnectApplePush();
        },
        Effect.catchTags({
          BadRequest: () => failed("refused"),
          Conflict: () => failed("no-phone"),
          ServiceUnavailable: () => failed("unavailable"),
        }),
        Effect.catch(() => failed("failed")),
      );
    }),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  "wrong-file": words.notificationsCardWrongFile,
  refused: words.notificationsCardRefused,
  "no-phone": words.notificationsCardNoPhone,
  unavailable: words.cardsDidNotAnswer({ service: "Apple" }),
  failed: words.cardsFailed,
};

export const NotificationsAskNoDeps = Html.component({
  name: "NotificationsAsk",
  props: Schema.Struct({
    id: Schema.String,
    asked: Schema.NullOr(Schema.Struct({ thread: ThreadId, toolCallId: Schema.String })),
  }),
  model: Schema.Struct({
    connecting: Schema.Boolean,
    connected: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: NotificationsAskMessage,
  events: NotificationsAskEvents,
}).make({
  init: () => ({ connecting: false, connected: false, declining: false, failure: null }),
  update: {
    PickedFile: ($, { file }) =>
      $.model.connecting || $.model.connected
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(ConnectApplePush.make({ file })),
    SucceededConnectApplePush: ($) =>
      $.evolve({ connecting: false, connected: true }).emit(NotificationsAskEvents.Connected()),
    FailedConnectApplePush: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) => {
      const { asked } = $.props;

      return $.model.declining || asked === null
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsk.make(asked).pipe(
              Command.map((declined) => NotificationsAskMessage.FinishedDecline({ declined })),
            ),
          );
    },
    FinishedDecline: ($, { declined }) =>
      declined ? $.evolve({ declining: false }) : $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { connecting, connected, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = connecting || connected || declining;

    return h.div
      .class("ask", "paper", "notifications-ask")
      .attrs({ role: "group", "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, Bell), title: words.cardsNotifications },
          h.p.class("ask-facts").children(words.notificationsCardFacts),
        ),
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({
                href: "https://developer.apple.com/account/resources/authkeys/add",
                target: "_blank",
                rel: "noreferrer",
              })
              .children(
                words.buttonsOpen({ name: "Apple Developer" }),
                Icon(h, ArrowUpRight).class("external"),
              ),
            h.p
              .class("ask-note")
              .children(
                ...around(
                  words.notificationsCardMakeKey({ first: gap, second: gap }),
                  h.strong("Apple Push Notifications service"),
                  h.strong("Sandbox & Production"),
                ),
              ),
          ),
          h.li.children(
            h.p.class("ask-note").children(words.notificationsCardDownload),
            h.div
              .class("key-fields")
              .children(
                AskFlag(h, failure === null ? null : failureWords[failure]),
                h.p.class("ask-note").children(words.cardsKeptEncrypted),
              ),
          ),
        ),
        connected
          ? Connected(h)
          : h.div.class("ask-actions").children(
              h.props.asked !== null &&
                NotNow(h, {
                  disabled: busy,
                  declining,
                  click: NotificationsAskMessage.RequestedDecline(),
                }),
              h.label.class("button", "primary", "choose-file").children(
                connecting ? words.buttonsChecking : words.notificationsCardChoose,
                h.input
                  .class("hidden-input")
                  .attrs({
                    type: "file",
                    accept: ".p8",
                    "aria-label": words.notificationsCardChoose,
                  })
                  .value("")
                  .disabled(busy)
                  .on("change", ({ files }) =>
                    files[0] === undefined
                      ? undefined
                      : NotificationsAskMessage.PickedFile({ file: files[0] }),
                  ),
              ),
            ),
      );
  },
});

export const NotificationsAsk = NotificationsAskNoDeps.pipe(
  Component.provide([ConnectApplePush.layer, DeclineAsk.layer]),
);
