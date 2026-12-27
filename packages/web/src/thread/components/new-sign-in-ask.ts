import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { SignIn } from "@lumkin/api/login.ts";
import { Icon } from "#components/icons.ts";
import { dayOf } from "#domain/thread.ts";
import { AskFlag, AskHead } from "./ask.ts";
import { dayLabel, timeOf } from "./clock.ts";
import { deviceIcon, newSignInTitle } from "./devices.ts";
import { words } from "#words.ts";

const Answer = Schema.Literals(["mine", "not-mine"]);

export const NewSignInAskMessage = UiSchema.TaggedEnum({
  RequestedAnswer: { answer: Answer },
  SucceededAnswer: {},
  FailedAnswer: {},
});

export class AnswerNewSignIn extends Command.Service<AnswerNewSignIn>()("thread/AnswerNewSignIn", {
  args: { id: SignIn.fields.id, answer: Answer },
  success: NewSignInAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { signIns } = yield* HttpApiClient.make(LumkinApi);

      return ({ id, answer }) =>
        (answer === "mine"
          ? signIns.confirm({ params: { id } })
          : signIns.end({ params: { id } })
        ).pipe(
          Effect.catchTag("NotFound", () => Effect.void),
          Effect.match({
            onSuccess: () => NewSignInAskMessage.SucceededAnswer(),
            onFailure: () => NewSignInAskMessage.FailedAnswer(),
          }),
        );
    }),
  );
}

export const NewSignInAskNoDeps = Html.component({
  name: "NewSignInAsk",
  props: Schema.Struct({
    id: SignIn.fields.id,
    device: SignIn.fields.device,
    signedInAt: Schema.Int,
    now: Schema.Number,
    timeZone: Schema.String,
  }),
  model: Schema.Struct({ answering: Schema.NullOr(Answer), failed: Schema.Boolean }),
  message: NewSignInAskMessage,
}).make({
  init: () => ({ answering: null, failed: false }),
  update: {
    RequestedAnswer: ($, { answer }) =>
      $.model.answering === null
        ? $.evolve({ answering: answer, failed: false }).run(
            AnswerNewSignIn.make({ id: $.props.id, answer }),
          )
        : $.model,
    SucceededAnswer: ($) => $.model,
    FailedAnswer: ($) => $.evolve({ answering: null, failed: true }),
  },
  view: (h, { answering, failed }) => {
    const { id, device, signedInAt, ...clock } = h.props;
    const title = `new-sign-in-${id}-title`;
    const day = dayLabel(dayOf(signedInAt, clock.timeZone), clock);

    return h.div
      .class("ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, deviceIcon(device)), title: newSignInTitle(device) },
          failed
            ? AskFlag(h, words.cardsFailed)
            : h.p
                .class("ask-facts")
                .children(words.newSignInWhen({ day, time: timeOf(signedInAt, clock) })),
        ),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(answering !== null)
            .on("click", NewSignInAskMessage.RequestedAnswer({ answer: "not-mine" }))
            .children(answering === "not-mine" ? words.newSignInSigningOut : words.newSignInNo),
          h.button
            .class("button", "primary")
            .attr("type", "button")
            .disabled(answering !== null)
            .on("click", NewSignInAskMessage.RequestedAnswer({ answer: "mine" }))
            .children(words.newSignInYes),
        ),
      );
  },
});

export const NewSignInAsk = NewSignInAskNoDeps.pipe(Component.provide([AnswerNewSignIn.layer]));
