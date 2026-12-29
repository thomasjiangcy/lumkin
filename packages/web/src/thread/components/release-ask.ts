import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Struct } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { ReleaseNotice } from "@lumkin/api/releases.ts";
import { shortVersion } from "@lumkin/words/versions.ts";
import { Flame } from "#components/flame.ts";
import { AskFlag, AskHead, NotNow } from "./ask.ts";
import { words } from "#words.ts";

const Answer = Schema.Literals(["update", "skip"]);

export const ReleaseAskMessage = UiSchema.TaggedEnum({
  RequestedAnswer: { answer: Answer },
  SucceededAnswer: {},
  FailedAnswer: {},
});

export class AnswerRelease extends Command.Service<AnswerRelease>()("thread/AnswerRelease", {
  args: { version: Schema.String, answer: Answer },
  success: ReleaseAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { release } = yield* HttpApiClient.make(LumkinApi);

      return ({ version, answer }) =>
        release[answer]({ params: { version } }).pipe(
          Effect.catchTag("NotFound", () => Effect.void),
          Effect.match({
            onSuccess: () => ReleaseAskMessage.SucceededAnswer(),
            onFailure: () => ReleaseAskMessage.FailedAnswer(),
          }),
        );
    }),
  );
}

export const releaseTitle = (step: (typeof ReleaseNotice.Type)["step"]) => {
  switch (step) {
    case "ready":
      return words.releaseAsk;
    case "updating":
      return words.releaseUpdating;
    case "failed":
      return words.releaseFailed;
  }
};

export const ReleaseAskNoDeps = Html.component({
  name: "ReleaseAsk",
  props: ReleaseNotice.mapFields(Struct.pick(["version", "running", "news", "step"])),
  model: Schema.Struct({ answering: Schema.NullOr(Answer), unsent: Schema.Boolean }),
  message: ReleaseAskMessage,
}).make({
  init: () => ({ answering: null, unsent: false }),
  update: {
    RequestedAnswer: ($, { answer }) =>
      $.model.answering === null
        ? $.evolve({ answering: answer, unsent: false }).run(
            AnswerRelease.make({ version: $.props.version, answer }),
          )
        : $.model,
    SucceededAnswer: ($) => $.model,
    FailedAnswer: ($) => $.evolve({ answering: null, unsent: true }),
  },
  view: (h, { answering, unsent }) => {
    const { version, running, news, step } = h.props;
    const failed = step === "failed";

    return h.div
      .class("ask", "release-ask", "paper")
      .attrs({ "aria-labelledby": "release-title" })
      .children(
        AskHead(
          h,
          { id: "release-title", mark: Flame(h), title: releaseTitle(step) },
          failed
            ? h.p
                .class("ask-facts")
                .children(words.releaseStillOn({ version: shortVersion(running) }))
            : news.length > 0 &&
                h.p
                  .class("ask-facts")
                  .children(words.releaseNews({ version: shortVersion(version) })),
          !failed &&
            news.length > 0 &&
            h.ul.class("news").children(news.map((line) => h.li.children(line))),
          !failed && h.p.class("ask-note").children(words.releaseTakes),
          AskFlag(h, unsent ? words.cardsFailed : null),
        ),
        h.div.class("ask-actions").children(
          NotNow(h, {
            disabled: answering !== null,
            declining: answering === "skip",
            click: ReleaseAskMessage.RequestedAnswer({ answer: "skip" }),
          }),
          h.button
            .class("button", "primary")
            .attr("type", "button")
            .disabled(answering !== null)
            .on("click", ReleaseAskMessage.RequestedAnswer({ answer: "update" }))
            .children(failed ? words.buttonsTryAgain : words.releaseUpdate),
        ),
      );
  },
});

export const ReleaseAsk = ReleaseAskNoDeps.pipe(Component.provide([AnswerRelease.layer]));
