import { ArrowUpRight, AudioLines } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { TranscriptionProblem, TranscriptionService } from "@lumkin/api/providers.ts";
import { Icon } from "#components/icons.ts";
import { problemTitle } from "#domain/problems.ts";
import { transcriptionServices } from "#domain/providers.ts";
import { Disconnected } from "./disconnected.ts";
import { TranscriptionAsk } from "./transcription-ask.ts";
import { words } from "#words.ts";

const Outcome = Schema.Literals(["works", "refused", "failed"]);

export const TranscriptionStoppedMessage = UiSchema.TaggedEnum({
  RequestedReconnect: {},
  CancelledReconnect: {},
  RequestedCheck: {},
  CompletedCheckTranscription: { outcome: Outcome },
});

export class CheckTranscription extends Command.Service<CheckTranscription>()(
  "thread/CheckTranscription",
  { args: {}, success: TranscriptionStoppedMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.checkTranscription().pipe(
          Effect.map(({ works }) => (works ? ("works" as const) : ("refused" as const))),
          Effect.orElseSucceed(() => "failed" as const),
          Effect.map((outcome) =>
            TranscriptionStoppedMessage.CompletedCheckTranscription({ outcome }),
          ),
        );
    }),
  );
}

export const TranscriptionStoppedNoDeps = Html.component({
  name: "TranscriptionStopped",
  props: Schema.Struct({ provider: TranscriptionService, problem: TranscriptionProblem }),
  model: Schema.Struct({
    reconnecting: Schema.Boolean,
    checking: Schema.Boolean,
    outcome: Schema.NullOr(Outcome),
  }),
  message: TranscriptionStoppedMessage,
}).make({
  init: () => ({ reconnecting: false, checking: false, outcome: null }),
  update: {
    RequestedReconnect: ($) => $.evolve({ reconnecting: true }),
    CancelledReconnect: ($) => $.evolve({ reconnecting: false }),
    RequestedCheck: ($) =>
      $.model.checking
        ? $.model
        : $.evolve({ checking: true, outcome: null }).run(CheckTranscription.make({})),
    CompletedCheckTranscription: ($, { outcome }) => $.evolve({ checking: false, outcome }),
  },
  view: (h, { reconnecting, checking, outcome }) => {
    const { name, site } = transcriptionServices[h.props.provider];
    const mark = Icon(h, AudioLines);
    const title = problemTitle({ kind: "transcription", ...h.props });

    if (h.props.problem === "account") {
      return Disconnected(h, {
        key: "transcription-account",
        mark,
        title,
        meaning: words.reconnectAccountRefused,
        flag:
          outcome === "refused"
            ? words.reconnectStillRefuses({ service: name })
            : outcome === "failed"
              ? words.reconnectCouldNotAsk({ service: name })
              : null,
        reconnect: null,
        others: [
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(checking)
            .on("click", TranscriptionStoppedMessage.RequestedCheck())
            .children(checking ? words.buttonsChecking : words.buttonsCheckAgain),
          h.a
            .class("button", "primary")
            .attrs({ href: site, target: "_blank", rel: "noreferrer" })
            .children(words.buttonsOpen({ name }), Icon(h, ArrowUpRight).class("external")),
        ],
      });
    }

    return reconnecting
      ? TranscriptionAsk(h, {
          key: "transcription-reconnect",
          props: {
            id: "transcription-reconnect",
            thread: "main",
            toolCallId: null,
            start: "cloudflare",
          },
          onEmit: { Cancelled: () => TranscriptionStoppedMessage.CancelledReconnect() },
        })
      : Disconnected(h, {
          key: "transcription-disconnected",
          mark,
          title,
          meaning: words.reconnectTranscription,
          reconnect: TranscriptionStoppedMessage.RequestedReconnect(),
        });
  },
});

export const TranscriptionStopped = TranscriptionStoppedNoDeps.pipe(
  Component.provide([CheckTranscription.layer]),
);
