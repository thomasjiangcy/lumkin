import { Check, Copy, PcCase } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskFlag, AskHead, declineAsk, Lapses, Loading } from "./ask.ts";
import { words } from "#words.ts";

const Code = Schema.Struct({ code: Schema.String, expiresAt: Schema.Int });

export const MachineAskMessage = UiSchema.TaggedEnum({
  SucceededGetJoinCode: Code.fields,
  FailedGetJoinCode: {},
  RequestedCode: {},
  CodeLapsed: {},
  RequestedCopy: {},
  SucceededCopyCommand: {},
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

export class CopyCommand extends Command.Service<CopyCommand>()("thread/CopyCommand", {
  args: { command: Schema.String },
  success: MachineAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ command }) =>
      Effect.promise(() => navigator.clipboard.writeText(command)).pipe(
        Effect.as(MachineAskMessage.SucceededCopyCommand()),
      ),
    ),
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
    copied: Schema.Boolean,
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
      copied: false,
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
        ranOut: $.model.ranOut || $.model.copied,
        copied: false,
      }).run(GetJoinCode.make({ thread: $.props.thread, toolCallId: $.props.toolCallId })),
    RequestedCopy: ($) =>
      $.model.current === null
        ? $.model
        : $.run(
            CopyCommand.make({
              command: `${scriptFrom($.props.origin)}${runWith($.model.current.code)}`,
            }),
          ),
    SucceededCopyCommand: ($) => $.evolve({ copied: true, ranOut: false }),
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
          { id: title, mark: Icon(h, PcCase), title: "Add a machine" },
          model.failed
            ? AskFlag(h, "Lumkin didn't answer. Check your connection, and try again.")
            : h.p
                .class("ask-facts")
                .children(
                  model.ranOut
                    ? "The code ran out. Copy the new one."
                    : "Run this on the computer you want to add.",
                ),
        ),
        current !== null &&
          h.button
            .key(current.code)
            .class("command")
            .attrs({ type: "button", "aria-label": model.copied ? "Copied" : "Copy the command" })
            .on("click", MachineAskMessage.RequestedCopy())
            .onMount(
              Lapses({ expiresAt: current.expiresAt }).pipe(
                Mount.map(() => MachineAskMessage.CodeLapsed()),
              ),
            )
            .children(
              h.code.children(
                scriptFrom(h.props.origin),
                h.span.class("run").children(runWith(current.code)),
              ),
              h.span
                .class("copy", model.copied && "copied")
                .children(Icon(h, model.copied ? Check : Copy)),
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
              .children(model.getting ? "Trying…" : "Try again"),
        ),
      );
  },
});

export const MachineAsk = MachineAskNoDeps.pipe(
  Component.provide([GetJoinCode.layer, CopyCommand.layer, DeclineMachineAsk.layer]),
);
