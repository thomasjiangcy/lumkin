import { MonitorSmartphone } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { QrCode } from "#components/qr-code.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { usePasskey } from "#queries/use-passkey.ts";
import { AskFlag, AskHead, DeclineAsk, Lapses, NotNow } from "./ask.ts";
import { Copied, Copying, CopyText } from "./copying.ts";
import { words } from "#words.ts";

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

const Problem = Schema.Literals(["no-passkey", "refused", "ran-out", "gone", "failed"]);

export const DeviceAskMessage = UiSchema.TaggedEnum({
  RequestedLink: {},
  SucceededGetDeviceLink: Link.fields,
  FailedGetDeviceLink: { problem: Problem },
  LinkLapsed: {},
  RequestedCopy: {},
  FinishedCopy: { copied: Copied },
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

const card = { thread: ThreadId, toolCallId: Schema.String };

export class GetDeviceLink extends Command.Service<GetDeviceLink>()("thread/GetDeviceLink", {
  args: card,
  success: DeviceAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const passkey = yield* usePasskey;
      const failed = (problem: typeof Problem.Type) =>
        Effect.succeed(DeviceAskMessage.FailedGetDeviceLink({ problem }));

      return ({ thread, toolCallId }) =>
        passkey.pipe(
          Effect.flatMap((response) =>
            lumkin.signIn.deviceLink({ payload: { response, thread, toolCallId } }),
          ),
          Effect.map((link) => DeviceAskMessage.SucceededGetDeviceLink(link)),
          Effect.catchTags({
            NoPasskeyUsed: () => failed("no-passkey"),
            BadRequest: () => failed("refused"),
            NotFound: () => failed("gone"),
          }),
          Effect.catch(() => failed("failed")),
        );
    }),
  );
}

const said: Record<typeof Problem.Type, string> = {
  "no-passkey": words.passkeyNotUsed,
  refused: words.passkeyRefused,
  "ran-out": words.deviceCardRanOut,
  gone: words.deviceCardAnswered,
  failed: words.cardsUnanswered,
};

export const DeviceAskNoDeps = Html.component({
  name: "DeviceAsk",
  props: Schema.Struct({ id: Schema.String, ...card }),
  model: Schema.Struct({
    link: Schema.NullOr(Link),
    getting: Schema.Boolean,
    copying: Copying,
    declining: Schema.Boolean,
    problem: Schema.NullOr(Problem),
  }),
  message: DeviceAskMessage,
}).make({
  init: () => ({ link: null, getting: false, copying: "ready", declining: false, problem: null }),
  update: {
    RequestedLink: ($) =>
      $.model.getting
        ? $.model
        : $.evolve({ getting: true, problem: null }).run(
            GetDeviceLink.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededGetDeviceLink: ($, { url, expiresAt }) =>
      $.evolve({ link: { url, expiresAt }, getting: false, copying: "ready" }),
    FailedGetDeviceLink: ($, { problem }) => $.evolve({ getting: false, problem }),
    LinkLapsed: ($) => $.evolve({ link: null, problem: "ran-out" }),
    RequestedCopy: ($) =>
      $.model.link === null
        ? $.model
        : $.run(
            CopyText.make({ text: $.model.link.url }).pipe(
              Command.map((copied) => DeviceAskMessage.FinishedCopy({ copied })),
            ),
          ),
    FinishedCopy: ($, { copied }) => $.evolve({ copying: copied }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, problem: null }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }).pipe(
              Command.map((declined) => DeviceAskMessage.FinishedDecline({ declined })),
            ),
          ),
    FinishedDecline: ($, { declined }) =>
      declined ? $.evolve({ declining: false }) : $.evolve({ declining: false, problem: "failed" }),
  },
  view: (h, { link, getting, copying, declining, problem }) => {
    const title = `${h.props.id}-title`;
    const flag =
      problem !== null
        ? said[problem]
        : link !== null && copying === "refused"
          ? words.deviceCardCopyRefused
          : null;

    return h.div
      .class("ask", "device-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, MonitorSmartphone), title: words.cardsAddSignIn },
          flag !== null
            ? AskFlag(h, flag)
            : h.p
                .class("ask-facts")
                .attr("role", "status")
                .children(
                  link !== null
                    ? words.deviceCardScan
                    : getting
                      ? words.deviceCardFollowBrowser
                      : words.deviceCardUsePasskeyFirst,
                ),
        ),
        link !== null &&
          h.div
            .key(link.url)
            .class("qr")
            .onMount(
              Lapses({ expiresAt: link.expiresAt }).pipe(
                Mount.map(() => DeviceAskMessage.LinkLapsed()),
              ),
            )
            .children(QrCode(h, link.url, words.deviceCardCode)),
        h.div.class("ask-actions").children(
          NotNow(h, {
            disabled: declining,
            declining,
            click: DeviceAskMessage.RequestedDecline(),
          }),
          h.button
            .key("next")
            .class("button", link === null && "primary")
            .attr("type", "button")
            .on(
              "click",
              link === null ? DeviceAskMessage.RequestedLink() : DeviceAskMessage.RequestedCopy(),
            )
            .children(
              link === null
                ? words.deviceCardUsePasskey
                : copying === "copied"
                  ? words.buttonsCopied
                  : words.deviceCardCopy,
            ),
        ),
      );
  },
});

export const DeviceAsk = DeviceAskNoDeps.pipe(
  Component.provide([GetDeviceLink.layer, CopyText.layer, DeclineAsk.layer]),
);
