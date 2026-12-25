import { TabletSmartphone } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { QrCode } from "#components/qr-code.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { usePasskey } from "#queries/use-passkey.ts";
import { AskFlag, AskHead, declineAsk, Lapses } from "./ask.ts";
import { words } from "#words.ts";

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

const Problem = Schema.Literals(["no-passkey", "refused", "ran-out", "gone", "failed"]);

export const IOSAskMessage = UiSchema.TaggedEnum({
  RequestedLink: {},
  SucceededGetIOSLink: Link.fields,
  FailedGetIOSLink: { problem: Problem },
  LinkLapsed: {},
  RequestedCopy: {},
  SucceededCopyIOSLink: {},
  RequestedDecline: {},
  SucceededDeclineIOSAsk: {},
  FailedDeclineIOSAsk: {},
});

const card = { thread: ThreadId, toolCallId: Schema.String };

export class GetIOSLink extends Command.Service<GetIOSLink>()("thread/GetIOSLink", {
  args: card,
  success: IOSAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const passkey = yield* usePasskey;
      const failed = (problem: typeof Problem.Type) =>
        Effect.succeed(IOSAskMessage.FailedGetIOSLink({ problem }));

      return ({ thread, toolCallId }) =>
        passkey.pipe(
          Effect.flatMap((response) =>
            lumkin.signIn.iosLink({ payload: { response, thread, toolCallId } }),
          ),
          Effect.map((link) => IOSAskMessage.SucceededGetIOSLink(link)),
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

export class CopyIOSLink extends Command.Service<CopyIOSLink>()("thread/CopyIOSLink", {
  args: { url: Schema.String },
  success: IOSAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ url }) =>
      Effect.promise(() => navigator.clipboard.writeText(url)).pipe(
        Effect.as(IOSAskMessage.SucceededCopyIOSLink()),
      ),
    ),
  );
}

export class DeclineIOSAsk extends Command.Service<DeclineIOSAsk>()("thread/DeclineIOSAsk", {
  args: card,
  success: IOSAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => IOSAskMessage.SucceededDeclineIOSAsk(),
              onFailure: () => IOSAskMessage.FailedDeclineIOSAsk(),
            }),
          ),
    ),
  );
}

const said: Record<typeof Problem.Type, string> = {
  "no-passkey": "No passkey was used. Try again.",
  refused: "That passkey wasn't accepted. Try again.",
  "ran-out": "The code ran out. Use your passkey for a new one.",
  gone: "This was already answered. Ask Lumkin for a new one.",
  failed: "Lumkin didn't answer. Check your connection, and try again.",
};

export const IOSAskNoDeps = Html.component({
  name: "IOSAsk",
  props: Schema.Struct({ id: Schema.String, ...card }),
  model: Schema.Struct({
    link: Schema.NullOr(Link),
    getting: Schema.Boolean,
    copied: Schema.Boolean,
    declining: Schema.Boolean,
    problem: Schema.NullOr(Problem),
  }),
  message: IOSAskMessage,
}).make({
  init: () => ({ link: null, getting: false, copied: false, declining: false, problem: null }),
  update: {
    RequestedLink: ($) =>
      $.model.getting
        ? $.model
        : $.evolve({ getting: true, problem: null }).run(
            GetIOSLink.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededGetIOSLink: ($, { url, expiresAt }) =>
      $.evolve({ link: { url, expiresAt }, getting: false, copied: false }),
    FailedGetIOSLink: ($, { problem }) => $.evolve({ getting: false, problem }),
    LinkLapsed: ($) => $.evolve({ link: null, problem: "ran-out" }),
    RequestedCopy: ($) =>
      $.model.link === null ? $.model : $.run(CopyIOSLink.make({ url: $.model.link.url })),
    SucceededCopyIOSLink: ($) => $.evolve({ copied: true }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, problem: null }).run(
            DeclineIOSAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDeclineIOSAsk: ($) => $.evolve({ declining: false }),
    FailedDeclineIOSAsk: ($) => $.evolve({ declining: false, problem: "failed" }),
  },
  view: (h, { link, getting, copied, declining, problem }) => {
    const title = `${h.props.id}-title`;

    return h.div
      .class("ask", "ios-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, TabletSmartphone), title: "Connect the Lumkin app" },
          problem !== null
            ? AskFlag(h, said[problem])
            : h.p
                .class("ask-facts")
                .attr("role", "status")
                .children(
                  link !== null
                    ? "Scan this with the Lumkin app."
                    : getting
                      ? "Follow your browser's steps."
                      : "Use your passkey to see the code.",
                ),
        ),
        link !== null &&
          h.div
            .key(link.url)
            .class("qr")
            .onMount(
              Lapses({ expiresAt: link.expiresAt }).pipe(
                Mount.map(() => IOSAskMessage.LinkLapsed()),
              ),
            )
            .children(QrCode(h, link.url, "The code for the Lumkin app")),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(declining)
            .on("click", IOSAskMessage.RequestedDecline())
            .children(declining ? words.buttonsSkipping : words.buttonsNotNow),
          h.button
            .key("next")
            .class("button", link === null && "primary")
            .attr("type", "button")
            .on(
              "click",
              link === null ? IOSAskMessage.RequestedLink() : IOSAskMessage.RequestedCopy(),
            )
            .children(link === null ? "Use passkey" : copied ? "Copied" : "Copy code"),
        ),
      );
  },
});

export const IOSAsk = IOSAskNoDeps.pipe(
  Component.provide([GetIOSLink.layer, CopyIOSLink.layer, DeclineIOSAsk.layer]),
);
