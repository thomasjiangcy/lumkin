import { ChevronDown } from "lucide";
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, Markdown } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Held } from "@lumkin/api/held.ts";
import { Id } from "@lumkin/api/ids.ts";
import { Icon } from "#components/icons.ts";
import { Stamp } from "#components/stamp.ts";
import { foldedWords, linesOf, written } from "@lumkin/words/emails.ts";
import { isOver } from "#domain/held.ts";
import { documentOf } from "./documents.ts";
import { AskFlag } from "./ask.ts";
import { Folds } from "./long-words.ts";
import { ShowAll } from "./show-all.ts";
import { words } from "#words.ts";

const Press = Schema.Literals(["approve", "undo", "discard"]);

export const LetterMessage = UiSchema.TaggedEnum({
  Pressed: { press: Press },
  Chose: { choice: Schema.String },
  Finished: { done: Schema.Boolean },
  Measured: { folds: Schema.Boolean },
  ToggledAll: {},
  ToggledLine: {},
  Postmarked: {},
});

const finished = Effect.match({
  onSuccess: () => LetterMessage.Finished({ done: true }),
  onFailure: () => LetterMessage.Finished({ done: false }),
});

export class PressLetter extends Command.Service<PressLetter>()("thread/PressLetter", {
  args: { id: Id, press: Press },
  success: LetterMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ id, press }) => finished(lumkin.held[press]({ params: { id } }));
    }),
  );
}

export class AnswerLetter extends Command.Service<AnswerLetter>()("thread/AnswerLetter", {
  args: { id: Id, choice: Schema.String },
  success: LetterMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ id, choice }) =>
        finished(lumkin.held.answer({ params: { id }, payload: { choice } }));
    }),
  );
}

const longSubject = 36;
const longestSubject = 110;

const Postmark = Subscription.make(
  "Postmark",
  Stream.fromEffect(Effect.as(Effect.sleep("900 millis"), LetterMessage.Postmarked())),
);

const views = {
  Link: (
    h: Html.H<typeof LetterMessage.Type>,
    { url }: Markdown.Link,
    content: Markdown.InlineContent<typeof LetterMessage.Type>,
  ) =>
    url.startsWith("mailto:")
      ? h.span.children(content)
      : h.a.attrs({ href: url, target: "_blank", rel: "noreferrer" }).children(content),
};

export const LetterNoDeps = Html.component({
  name: "Letter",
  props: Schema.Struct({
    held: Held,
    before: Schema.NullOr(Held),
    showFrom: Schema.Boolean,
  }),
  model: Schema.Struct({
    pressedAt: Schema.NullOr(Schema.Int),
    failed: Schema.Boolean,
    folds: Schema.Boolean,
    all: Schema.Boolean,
    opened: Schema.Boolean,
    postmarked: Schema.Boolean,
  }),
  message: LetterMessage,
}).make({
  init: ({ props }) => ({
    pressedAt: null,
    failed: false,
    folds: false,
    all: false,
    opened: false,
    postmarked: props.held.state === "done",
  }),
  subscriptions: ({ model, props }) => [
    props.held.state === "done" && !model.postmarked && Postmark,
  ],
  update: {
    Pressed: ($, { press }) =>
      $.model.pressedAt === $.props.held.changedAt
        ? $.model
        : $.evolve({ pressedAt: $.props.held.changedAt, failed: false }).run(
            PressLetter.make({ id: $.props.held.id, press }),
          ),
    Chose: ($, { choice }) =>
      $.model.pressedAt === $.props.held.changedAt
        ? $.model
        : $.evolve({ pressedAt: $.props.held.changedAt, failed: false }).run(
            AnswerLetter.make({ id: $.props.held.id, choice }),
          ),
    Finished: ($, { done }) => (done ? $.model : $.evolve({ pressedAt: null, failed: true })),
    Measured: ($, { folds }) =>
      $.model.folds && !$.model.all && !folds ? $.model : $.evolve({ folds }),
    ToggledAll: ($) => $.evolve({ all: !$.model.all }),
    ToggledLine: ($) => $.evolve({ opened: !$.model.opened }),
    Postmarked: ($) => $.evolve({ postmarked: true }),
  },
  view: (h, { pressedAt, failed, folds, all, opened, postmarked }) => {
    const { held, before, showFrom } = h.props;
    const { action, state } = held;
    const title = `letter-${held.id}`;
    const done = state === "done";
    const line = done ? postmarked : isOver(held);
    const shut = line && !opened;
    const busy = pressedAt === held.changedAt;
    const marks = state === "waiting" || state === "failed" || state === "asked";
    const said = linesOf(words, action, before?.action ?? null, showFrom);
    const [first, ...rest] = said;
    const { paragraphs, littleChanged } = written(action.text, before?.action.text ?? null);
    const long = action.subject.length > longSubject;
    const clamped = action.subject.length > longestSubject;
    const folded = !line && !all;
    const onlyChanged = folded && folds && littleChanged;
    const piece = ({ text, changed }: (typeof said)[number]) =>
      changed && marks ? h.mark(text) : text;
    const Button = (label: string, press: typeof Press.Type, look: "primary" | "quiet" | "undo") =>
      h.button
        .key(press)
        .class("button", look)
        .attr("type", "button")
        .disabled(busy)
        .on("click", LetterMessage.Pressed({ press }))
        .children(label);
    const status = (text: string) =>
      h.span.key("status").class("letter-status").attr("role", "status").children(text);

    const actions = () => {
      switch (state) {
        case "waiting":
          return [
            Button(words.buttonsDiscard, "discard", "quiet"),
            Button(busy ? words.emailSending : words.buttonsSend, "approve", "primary"),
          ];
        case "failed":
          return [
            status(words.emailFailed),
            Button(words.buttonsDiscard, "discard", "quiet"),
            Button(busy ? words.emailSending : words.buttonsSendAgain, "approve", "primary"),
          ];
        case "going":
          return [status(words.emailSending), Button(words.buttonsUndo, "undo", "undo")];
        case "sending":
          return [status(words.emailSending)];
        case "done":
          return [!line && status(words.emailSent)];
        default:
          return [];
      }
    };

    return h.article
      .class("letter", line && "over", shut && "shut", done && "sent", !done && line && "unsent")
      .attr("aria-labelledby", title)
      .children(
        line
          ? h.button
              .key("line")
              .class("letter-line")
              .attrs({ type: "button", "aria-expanded": String(opened) })
              .on("click", LetterMessage.ToggledLine())
              .children(
                h.span(done && opened ? words.emailSent : foldedWords(words, held)),
                Icon(h, ChevronDown),
              )
          : h.p
              .key("first")
              .class("letter-line")
              .children(first !== undefined && piece(first)),
        h.div.key("stamp").class("letter-stamp").children(Stamp(h)),
        h.div
          .key("page")
          .class("letter-fold", shut && "closed")
          .children(
            h.div.children(
              h.div.class("letter-page").children(
                h.div
                  .class("letter-lines")
                  .children((line ? said : rest).map((each) => h.p(piece(each)))),
                h.h2
                  .attr("id", title)
                  .class(long && "long", folded && clamped && "clamped")
                  .children(
                    piece({
                      text: action.subject === "" ? words.emailNoSubject : action.subject,
                      changed: before !== null && before.action.subject !== action.subject,
                    }),
                  ),
                h.div
                  .class(
                    "letter-text",
                    folded && folds && !onlyChanged && "folded",
                    onlyChanged && "only-changed",
                  )
                  .onMount(Folds().pipe(Mount.map((folds) => LetterMessage.Measured({ folds }))))
                  .children(
                    paragraphs.map(({ pieces, changed }) =>
                      h.p.class(changed && "changed").children(pieces.map(piece)),
                    ),
                  ),
                onlyChanged && h.p.class("letter-same").children(words.emailRestIsSame),
                !line &&
                  (folds || clamped) &&
                  ShowAll(h, all).on("click", LetterMessage.ToggledAll()),
              ),
            ),
          ),
        h.div
          .key("actions")
          .class("letter-fold", "letter-foot", line && "closed", !line && all && "stays")
          .children(
            h.div.children(
              held.question !== null &&
                state === "asked" &&
                h.div
                  .class("letter-question")
                  .attr("role", "group")
                  .attr("aria-labelledby", `${title}-question`)
                  .children(
                    h.div
                      .class("letter-asked")
                      .attr("id", `${title}-question`)
                      .children(
                        held.question.title !== "" && h.strong(held.question.title),
                        Markdown.viewBlocks(h, documentOf(held.question.message), { views }),
                      ),
                    held.question.choices.map(({ value, label }) =>
                      h.button
                        .key(value)
                        .class("button")
                        .attr("type", "button")
                        .disabled(busy)
                        .on("click", LetterMessage.Chose({ choice: value }))
                        .children(label),
                    ),
                  ),
              failed && h.div.class("letter-flag").children(AskFlag(h, words.cardsFailed)),
              state !== "asked" && h.div.class("letter-actions").children(...actions()),
            ),
          ),
      );
  },
});

export const Letter = LetterNoDeps.pipe(Component.provide([PressLetter.layer, AnswerLetter.layer]));
