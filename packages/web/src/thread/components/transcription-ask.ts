import { ArrowUpRight, AudioLines } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import { Icon } from "#components/icons.ts";
import { AskHead, declineAsk, KeyFields, Loading, Unread } from "./ask.ts";
import { LocalTranscription, LocalTranscriptionAsk } from "./local-transcription.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { around, gap } from "@lumkin/words/around.ts";
import { words } from "#words.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const TranscriptionAskMessage = UiSchema.TaggedEnum({
  SucceededReadLocal: { status: LocalTranscriptionStatus },
  FailedReadLocal: {},
  RequestedRead: {},
  RequestedLocal: {},
  SucceededChooseLocal: { status: LocalTranscriptionStatus },
  FailedChooseLocal: {},
  WaitedForDownload: {},
  RequestedCancelDownload: {},
  SucceededCancelDownload: {},
  FailedCancelDownload: {},
  RequestedCloudflare: {},
  RequestedBack: {},
  UpdatedAccountId: { text: Schema.String },
  UpdatedToken: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectCloudflare: {},
  FailedConnectCloudflare: { failure: Failure },
  RequestedDecline: {},
  RequestedCancel: {},
  SucceededDeclineTranscription: {},
  FailedDeclineTranscription: {},
});

export const TranscriptionAskEvents = UiSchema.TaggedEnum({ Cancelled: {} });

export class ReadLocal extends Command.Service<ReadLocal>()("thread/ReadLocal", {
  args: {},
  success: TranscriptionAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.localTranscription.status().pipe(
          Effect.match({
            onSuccess: (status) => TranscriptionAskMessage.SucceededReadLocal({ status }),
            onFailure: () => TranscriptionAskMessage.FailedReadLocal(),
          }),
        );
    }),
  );
}

export class ChooseLocal extends Command.Service<ChooseLocal>()("thread/ChooseLocal", {
  args: {},
  success: TranscriptionAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.localTranscription.choose().pipe(
          Effect.match({
            onSuccess: (status) => TranscriptionAskMessage.SucceededChooseLocal({ status }),
            onFailure: () => TranscriptionAskMessage.FailedChooseLocal(),
          }),
        );
    }),
  );
}

export class CancelDownload extends Command.Service<CancelDownload>()("thread/CancelDownload", {
  args: {},
  success: TranscriptionAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.localTranscription.cancel().pipe(
          Effect.match({
            onSuccess: () => TranscriptionAskMessage.SucceededCancelDownload(),
            onFailure: () => TranscriptionAskMessage.FailedCancelDownload(),
          }),
        );
    }),
  );
}

export const WaitForDownload = Command.make("WaitForDownload", {}, () =>
  Effect.as(Effect.sleep(1000), TranscriptionAskMessage.WaitedForDownload()),
);

export class ConnectCloudflare extends Command.Service<ConnectCloudflare>()(
  "thread/ConnectCloudflare",
  {
    args: { accountId: Schema.String, token: Schema.String },
    success: TranscriptionAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ accountId, token }) =>
        lumkin.cloudflare
          .connect({
            payload: { accountId: accountId.trim(), token: Redacted.make(token.trim()) },
          })
          .pipe(
            Effect.match({
              onSuccess: () => TranscriptionAskMessage.SucceededConnectCloudflare(),
              onFailure: (error) =>
                TranscriptionAskMessage.FailedConnectCloudflare({
                  failure:
                    error._tag === "BadRequest"
                      ? "refused"
                      : error._tag === "ServiceUnavailable"
                        ? "unavailable"
                        : "failed",
                }),
            }),
          );
    }),
  );
}

export class DeclineTranscription extends Command.Service<DeclineTranscription>()(
  "thread/DeclineTranscription",
  { args: { thread: ThreadId, toolCallId: Schema.String }, success: TranscriptionAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => TranscriptionAskMessage.SucceededDeclineTranscription(),
              onFailure: () => TranscriptionAskMessage.FailedDeclineTranscription(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: words.transcriptionCardRefused,
  unavailable: words.cardsDidNotAnswer({ service: words.servicesCloudflare }),
  failed: words.cardsFailed,
};

const heard = (
  status: typeof LocalTranscriptionStatus.Type,
  chosen: boolean,
): typeof LocalTranscription.Type | null => {
  switch (status._tag) {
    case "Absent":
      return { state: "absent" };
    case "DoesNotFit":
      return null;
    case "DownloadFailed":
      return { state: "failed" };
    case "Ready":
      return { state: chosen ? "ready" : "unused" };
    case "Downloading": {
      const { received, total } = status;

      return {
        state: "downloading",
        ...(total === null ? {} : { download: { received, total } }),
      };
    }
  }
};

export const TranscriptionAskNoDeps = Html.component({
  name: "TranscriptionAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.NullOr(Schema.String),
    start: Schema.Literals(["local", "cloudflare"]),
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "local", "cloudflare"]),
    local: Schema.NullOr(LocalTranscription),
    accountId: Schema.String,
    token: Schema.String,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: TranscriptionAskMessage,
  events: TranscriptionAskEvents,
}).make({
  init: ($) => {
    const fresh = {
      local: null,
      accountId: "",
      token: "",
      connecting: false,
      declining: false,
      failure: null,
    };

    return $.props.start === "cloudflare"
      ? { ...fresh, step: "cloudflare" as const }
      : $.set({ ...fresh, step: "loading" }).run(ReadLocal.make({}));
  },
  update: {
    SucceededReadLocal: ($, { status }) => {
      const { step, local } = $.model;
      const waiting = local?.state === "downloading";

      if (step === "cloudflare" || (step === "local" && !waiting)) {
        return $.model;
      }
      const now = heard(status, waiting);
      const next = $.evolve({ step: now === null ? "cloudflare" : "local", local: now });

      return now?.state === "downloading" ? next.run(WaitForDownload.make()) : next;
    },
    FailedReadLocal: ($) =>
      $.model.local?.state === "downloading"
        ? $.run(WaitForDownload.make())
        : $.model.step === "loading" || $.model.step === "retrying"
          ? $.evolve({ step: "unread" })
          : $.model,
    RequestedRead: ($) => $.evolve({ step: "retrying" }).run(ReadLocal.make({})),
    RequestedLocal: ($) =>
      $.evolve({
        local: { state: $.model.local?.state === "unused" ? "starting" : "downloading" },
        failure: null,
      }).run(ChooseLocal.make({})),
    SucceededChooseLocal: ($, { status }) => {
      const { local } = $.model;

      if (local?.state !== "downloading" && local?.state !== "starting") {
        return $.model;
      }
      const now = heard(status, true);
      const next = $.evolve({ step: now === null ? "cloudflare" : "local", local: now });

      return now?.state === "downloading" ? next.run(WaitForDownload.make()) : next;
    },
    FailedChooseLocal: ($) =>
      $.evolve({
        local: { state: $.model.local?.state === "starting" ? "unused" : "absent" },
        failure: "failed",
      }),
    WaitedForDownload: ($) =>
      $.model.local?.state === "downloading" ? $.run(ReadLocal.make({})) : $.model,
    RequestedCancelDownload: ($) =>
      $.evolve({ local: { state: "absent" }, failure: null }).run(CancelDownload.make({})),
    SucceededCancelDownload: ($) => $.model,
    FailedCancelDownload: ($) =>
      $.evolve({ step: "local", local: { state: "downloading" }, failure: "failed" }).run(
        ReadLocal.make({}),
      ),
    RequestedCloudflare: ($) => {
      const next = $.evolve({ step: "cloudflare", failure: null });

      return $.model.local?.state === "downloading"
        ? next.evolve({ local: { state: "absent" } }).run(CancelDownload.make({}))
        : next;
    },
    RequestedBack: ($) => $.evolve({ step: "local", failure: null }),
    UpdatedAccountId: ($, { text }) => $.evolve({ accountId: text, failure: null }),
    UpdatedToken: ($, { text }) => $.evolve({ token: text, failure: null }),
    RequestedConnect: ($) => {
      const { accountId, token, connecting } = $.model;

      return connecting || accountId.trim() === "" || token.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectCloudflare.make({ accountId, token }),
          );
    },
    SucceededConnectCloudflare: ($) => $.evolve({ accountId: "", token: "", connecting: false }),
    FailedConnectCloudflare: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining || toolCallId === null
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineTranscription.make({ thread, toolCallId }),
          );
    },
    RequestedCancel: ($) => $.emit(TranscriptionAskEvents.Cancelled()),
    SucceededDeclineTranscription: ($) => $.evolve({ declining: false }),
    FailedDeclineTranscription: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { step, local, accountId, token, connecting, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = connecting || declining;
    const flag = failure === null ? null : failureWords[failure];
    const notNow = h.button
      .class("button", "quiet")
      .attr("type", "button")
      .disabled(busy)
      .on(
        "click",
        h.props.toolCallId === null
          ? TranscriptionAskMessage.RequestedCancel()
          : TranscriptionAskMessage.RequestedDecline(),
      )
      .children(
        h.props.toolCallId === null
          ? words.buttonsCancel
          : declining
            ? words.buttonsSkipping
            : words.buttonsNotNow,
      );

    if (step === "loading") {
      return Loading(h);
    }
    if (step === "unread" || step === "retrying") {
      return Unread(h, {
        id: title,
        mark: Icon(h, AudioLines),
        title: words.cardsTranscription,
        retrying: step === "retrying",
        retry: TranscriptionAskMessage.RequestedRead(),
        notNow,
      });
    }
    if (step === "local" && local !== null) {
      return LocalTranscriptionAsk(h, title, local, {
        flag,
        declining,
        choose: TranscriptionAskMessage.RequestedLocal(),
        cancel: TranscriptionAskMessage.RequestedCancelDownload(),
        useCloudflare: TranscriptionAskMessage.RequestedCloudflare(),
        decline: TranscriptionAskMessage.RequestedDecline(),
      });
    }

    return h.form
      .key("cloudflare")
      .class("ask", "paper", failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", TranscriptionAskMessage.RequestedConnect())
      .children(
        AskHead(
          h,
          {
            id: title,
            mark: Icon(h, AudioLines),
            title: local === null ? words.cardsTranscription : words.transcriptionCardUseCloudflare,
            back: local !== null && TranscriptionAskMessage.RequestedBack(),
            disabled: busy,
          },
          h.p.class("ask-facts").children(words.transcriptionCardFacts),
        ),
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({
                href: "https://dash.cloudflare.com/?to=/:account/ai/workers-ai",
                target: "_blank",
                rel: "noreferrer",
              })
              .children(
                words.buttonsOpen({ name: "Workers AI" }),
                Icon(h, ArrowUpRight).class("external"),
              ),
            h.p
              .class("ask-note")
              .children(
                ...around(
                  words.transcriptionCardMakeToken({ first: gap, second: gap }),
                  h.strong("Use REST API"),
                  h.strong("Create a Workers AI API Token"),
                ),
              ),
          ),
          h.li.children(
            h.p.class("ask-note").children(words.transcriptionCardPaste),
            KeyFields(h, {
              fields: [
                {
                  name: words.transcriptionCardAccountId,
                  shown: true,
                  value: accountId,
                  update: (text) => TranscriptionAskMessage.UpdatedAccountId({ text }),
                },
                {
                  name: words.transcriptionCardToken,
                  value: token,
                  update: (text) => TranscriptionAskMessage.UpdatedToken({ text }),
                },
              ],
              disabled: busy,
              flag,
            }),
          ),
        ),

        h.div.class("ask-actions").children(
          notNow,
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(busy || accountId.trim() === "" || token.trim() === "")
            .children(connecting ? words.buttonsChecking : words.buttonsConnect),
        ),
      );
  },
});

export const TranscriptionAsk = TranscriptionAskNoDeps.pipe(
  Component.provide([
    ReadLocal.layer,
    ChooseLocal.layer,
    CancelDownload.layer,
    ConnectCloudflare.layer,
    DeclineTranscription.layer,
  ]),
);
