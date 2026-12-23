import { AudioLines, Check, PcCase } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Disconnecting, LumkinApi, ModelSwitch } from "@lumkin/api";
import type { ModelProvider } from "@lumkin/api/providers.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark, Logo, ParallelMark, TelegramMark } from "#components/logos.ts";
import {
  connectionNames,
  credentialNames,
  onPlan,
  providerNames,
  providerOf,
  transcriptionServices,
} from "#domain/providers.ts";
import { AskFlag, AskHead, declineAsk } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

export const ConfirmAskMessage = UiSchema.TaggedEnum({
  RequestedAccept: {},
  SucceededAccept: {},
  FailedAccept: {},
  RequestedDecline: {},
  SucceededDecline: {},
  FailedDecline: {},
});

export class AcceptAsk extends Command.Service<AcceptAsk>()("thread/AcceptAsk", {
  args: {
    thread: ThreadId,
    toolCallId: Schema.String,
    kind: Schema.Literals(["switch-model", "disconnect"]),
  },
  success: ConfirmAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, toolCallId, kind }) =>
        (kind === "switch-model"
          ? lumkin.model.acceptSwitch({ params: { id: thread, toolCallId } })
          : lumkin.connections.acceptDisconnect({ params: { id: thread, toolCallId } })
        ).pipe(
          Effect.catchTag("NotFound", () => Effect.void),
          Effect.match({
            onSuccess: () => ConfirmAskMessage.SucceededAccept(),
            onFailure: () => ConfirmAskMessage.FailedAccept(),
          }),
        );
    }),
  );
}

export class DeclineConfirm extends Command.Service<DeclineConfirm>()("thread/DeclineConfirm", {
  args: { thread: ThreadId, toolCallId: Schema.String },
  success: ConfirmAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => ConfirmAskMessage.SucceededDecline(),
              onFailure: () => ConfirmAskMessage.FailedDecline(),
            }),
          ),
    ),
  );
}

const Asked = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("switch-model"), to: ModelSwitch }),
  Schema.Struct({ kind: Schema.Literal("disconnect"), from: Disconnecting }),
]);

const forgottenKey = (name: string, key = "key") =>
  `Lumkin forgets your ${name} ${key}. The ${key} itself still works until you delete it at ${name}.`;

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${connectionNames[provider]}?`
    : name === ""
      ? `Switch back to your ${connectionNames[provider]}'s own model?`
      : `Switch to ${name}?`;

const uncached = (provider: typeof ModelProvider.Type) =>
  `Each thread's next reply reads it without the cache, which ${onPlan.has(provider) ? "uses more of your plan" : "costs more"}.`;

const keptFor: Readonly<Record<typeof ModelProvider.Type, string>> = {
  claude_plan: "You stay signed in to Claude on Lumkin's computer.",
  chatgpt_plan: "To use ChatGPT again, you sign in again.",
  anthropic_api: forgottenKey(providerNames.anthropic),
  openai_api: forgottenKey(providerNames.openai),
};

const disconnectWords = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return {
        title: `Disconnect ${from.account}?`,
        facts: from.usedByOthers
          ? "Lumkin won't be able to use its Gmail or Calendar for you. Someone else here uses it too, so theirs stays connected."
          : "Lumkin won't be able to use its Gmail or Calendar, and its access ends at Google too.",
        note: `Lumkin's copy of its calendars goes, with your reminders about those events. What it already read stays in your threads.${from.usedByOthers ? "" : " Another Lumkin set up with the same Google app loses this account as well."}`,
      };
    case "model":
      return {
        title: `Disconnect your ${credentialNames[from.provider]}?`,
        facts:
          from.next === null
            ? "It's the only one connected, so Lumkin can't reply anywhere until you connect another."
            : from.inUse
              ? `Lumkin will think with your ${connectionNames[from.next]} instead. ${uncached(from.next)}`
              : "Lumkin isn't using it now, so its replies don't change.",
        note: keptFor[from.provider],
      };
    case "search":
      return {
        title: "Disconnect web search?",
        facts: "Lumkin will ask to connect it again the next time it needs to search.",
        note: from.withKey ? forgottenKey("Parallel") : null,
      };
    case "transcription":
      return {
        title: "Turn off transcription?",
        facts: "Lumkin won't be able to transcribe audio from you, or anyone you've invited.",
        note:
          from.keyFor === null
            ? null
            : forgottenKey(transcriptionServices[from.keyFor].name, "token"),
      };
    case "telegram":
      return {
        title: `Disconnect @${from.account}?`,
        facts: `Your Telegram messages won't reach Lumkin, and Lumkin can't reply there.${from.ends === "everyone" ? " It stops for everyone else here too." : ""}`,
        note: from.ends === "pairing" ? null : "The bot itself stays yours, in BotFather.",
      };
    case "machine":
      return {
        title: `Remove ${from.name}?`,
        facts: "It disconnects now, and can't connect again unless you add it again.",
        note: null,
      };
  }
};

const buttonWords = ({ kind }: typeof Disconnecting.Type) => {
  switch (kind) {
    case "machine":
      return { accept: "Remove", accepting: "Removing…", accepted: "Removed" };
    case "transcription":
      return { accept: "Turn off", accepting: "Turning off…", accepted: "Turned off" };
    default:
      return { accept: "Disconnect", accepting: "Disconnecting…", accepted: "Disconnected" };
  }
};

export const wordsFor = (asked: typeof Asked.Type) =>
  asked.kind === "switch-model"
    ? {
        title: switchQuestion(asked.to),
        facts: `Lumkin thinks with it in every thread. ${uncached(asked.to.provider)}`,
        note: null,
        accept: "Switch",
        accepting: "Switching…",
        accepted: "Switched",
      }
    : {
        ...disconnectWords(asked.from),
        ...buttonWords(asked.from),
      };

export const markFor = <M>(h: Html.H<M>, asked: typeof Asked.Type) => {
  if (asked.kind === "switch-model") {
    return Logo(h, providerOf[asked.to.provider]);
  }
  switch (asked.from.kind) {
    case "google":
      return GoogleMark(h);
    case "model":
      return Logo(h, providerOf[asked.from.provider]);
    case "search":
      return ParallelMark(h);
    case "transcription":
      return Icon(h, AudioLines);
    case "telegram":
      return TelegramMark(h);
    case "machine":
      return Icon(h, PcCase);
  }
};

export const ConfirmAskNoDeps = Html.component({
  name: "ConfirmAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    asked: Asked,
  }),
  model: Schema.Struct({
    accepting: Schema.Boolean,
    accepted: Schema.Boolean,
    declining: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: ConfirmAskMessage,
}).make({
  init: () => ({ accepting: false, accepted: false, declining: false, failed: false }),
  update: {
    RequestedAccept: ($) =>
      $.model.accepting || $.model.declining
        ? $.model
        : $.evolve({ accepting: true, failed: false }).run(
            AcceptAsk.make({
              thread: $.props.thread,
              toolCallId: $.props.toolCallId,
              kind: $.props.asked.kind,
            }),
          ),
    SucceededAccept: ($) => $.evolve({ accepting: false, accepted: true }),
    FailedAccept: ($) => $.evolve({ accepting: false, failed: true }),
    RequestedDecline: ($) =>
      $.model.accepting || $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclineConfirm.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDecline: ($) => $.evolve({ declining: false }),
    FailedDecline: ($) => $.evolve({ declining: false, failed: true }),
  },
  view: (h, { accepting, accepted, declining, failed }) => {
    const title = `${h.props.id}-title`;
    const words = wordsFor(h.props.asked);
    const busy = accepting || declining || accepted;

    return h.form
      .class("ask", "paper")
      .attrs({ "aria-labelledby": title })
      .on("submit", ConfirmAskMessage.RequestedAccept())
      .children(
        AskHead(
          h,
          { id: title, mark: markFor(h, h.props.asked), title: words.title },
          h.p.class("ask-facts").children(words.facts),
          words.note !== null && h.p.class("ask-note").children(words.note),
          AskFlag(
            h,
            failed ? "That didn't go through. Check your connection, and try again." : null,
          ),
        ),
        accepted
          ? h.div
              .class("ask-actions")
              .children(
                h.span
                  .class("connected")
                  .attr("role", "status")
                  .children(Icon(h, Check), words.accepted),
              )
          : h.div.class("ask-actions").children(
              h.button
                .class("button", "quiet")
                .attr("type", "button")
                .disabled(busy)
                .on("click", ConfirmAskMessage.RequestedDecline())
                .children(declining ? "Skipping…" : "Not now"),
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy)
                .children(accepting ? words.accepting : words.accept),
            ),
      );
  },
});

export const ConfirmAsk = ConfirmAskNoDeps.pipe(
  Component.provide([AcceptAsk.layer, DeclineConfirm.layer]),
);
