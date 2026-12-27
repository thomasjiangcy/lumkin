import { PcCase } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, declineAsk, Loading } from "./ask.ts";
import { Copied, Copying, CopyLine, CopyText } from "./copying.ts";
import { words } from "#words.ts";

const Code = Schema.Struct({ code: Schema.String, expiresAt: Schema.Int });

export const MachineAskMessage = UiSchema.TaggedEnum({
  SucceededGetJoinCode: Code.fields,
  FailedGetJoinCode: {},
  RequestedCode: {},
  CodeLapsed: {},
  RequestedCopy: {},
  FinishedCopy: { copied: Copied },
  RequestedDecline: {},
  SucceededDeclineMachineAsk: {},
  FailedDeclineMachineAsk: {},
});

const card = { thread: ThreadId, toolCallId: Schema.String };

export class GetJoinCode extends Command.Service<GetJoinCode>()("thread/GetJoinCode", {
  args: card,
  success: MachineAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, toolCallId }) =>
        lumkin.machines.joinCode({ params: { id: thread, toolCallId } }).pipe(
          Effect.match({
            onSuccess: (code) => MachineAskMessage.SucceededGetJoinCode(code),
            onFailure: () => MachineAskMessage.FailedGetJoinCode(),
          }),
        );
    }),
  );
}

export class DeclineMachineAsk extends Command.Service<DeclineMachineAsk>()(
  "thread/DeclineMachineAsk",
  { args: card, success: MachineAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => MachineAskMessage.SucceededDeclineMachineAsk(),
              onFailure: () => MachineAskMessage.FailedDeclineMachineAsk(),
            }),
          ),
    ),
  );
}

const scriptFrom = (origin: string) => `curl -fsSL ${origin}/join | `;

const runWith = (code: string) => `sh -s ${code}`;

export const MachineAskNoDeps = Html.component({
  name: "MachineAsk",
  props: Schema.Struct({ id: Schema.String, ...card, origin: Schema.String }),
  model: Schema.Struct({
    current: Schema.NullOr(Code),
    getting: Schema.Boolean,
    copying: Copying,
    ranOut: Schema.Boolean,
    declining: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: MachineAskMessage,
}).make({
  init: ($) =>
    $.set({
      current: null,
      getting: true,
      copying: "ready",
      ranOut: false,
      declining: false,
      failed: false,
    }).run(GetJoinCode.make({ thread: $.props.thread, toolCallId: $.props.toolCallId })),
  update: {
    SucceededGetJoinCode: ($, { code, expiresAt }) =>
      $.evolve({ current: { code, expiresAt }, getting: false, failed: false }),
    FailedGetJoinCode: ($) => $.evolve({ getting: false, failed: true }),
    RequestedCode: ($) =>
      $.model.getting
        ? $.model
        : $.evolve({ getting: true }).run(
            GetJoinCode.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    CodeLapsed: ($) =>
      $.evolve({
        current: null,
        getting: true,
        ranOut: $.model.ranOut || $.model.copying !== "ready",
        copying: "ready",
      }).run(GetJoinCode.make({ thread: $.props.thread, toolCallId: $.props.toolCallId })),
    RequestedCopy: ($) =>
      $.model.current === null
        ? $.model
        : $.run(
            CopyText.make({
              text: `${scriptFrom($.props.origin)}${runWith($.model.current.code)}`,
            }).pipe(Command.map((copied) => MachineAskMessage.FinishedCopy({ copied }))),
          ),
    FinishedCopy: ($, { copied }) => $.evolve({ copying: copied, ranOut: false }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclineMachineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDeclineMachineAsk: ($) => $.evolve({ declining: false }),
    FailedDeclineMachineAsk: ($) => $.evolve({ declining: false, failed: true }),
  },
  view: (h, model) => {
    const title = `${h.props.id}-title`;
    const { current } = model;

    if (current === null && !model.failed && !model.ranOut) {
      return Loading(h);
    }

    return h.div
      .class("ask", "copy-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, PcCase), title: words.cardsMachine },
          model.failed || model.copying === "refused"
            ? AskFlag(h, model.failed ? words.cardsUnanswered : words.cardsCopyRefused)
            : h.p
                .class("ask-facts")
                .children(model.ranOut ? words.cardsCodeRanOut : words.machineCardRun),
        ),
        current !== null &&
          CopyLine(
            h,
            {
              key: current.code,
              label: words.machineCardCopy,
              copying: model.copying,
              copy: MachineAskMessage.RequestedCopy(),
              expiresAt: current.expiresAt,
              lapsed: MachineAskMessage.CodeLapsed(),
            },
            scriptFrom(h.props.origin),
            h.span.class("run").children(runWith(current.code)),
          ),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(model.declining)
            .on("click", MachineAskMessage.RequestedDecline())
            .children(model.declining ? words.buttonsSkipping : words.buttonsNotNow),
          model.failed &&
            current === null &&
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(model.getting)
              .on("click", MachineAskMessage.RequestedCode())
              .children(model.getting ? words.buttonsTrying : words.buttonsTryAgain),
        ),
      );
  },
});

export const MachineAsk = MachineAskNoDeps.pipe(
  Component.provide([GetJoinCode.layer, CopyText.layer, DeclineMachineAsk.layer]),
);
