import { ChevronDown } from "lucide";
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, Markdown } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Held, type ShareAnswer } from "@lumkin/api/held.ts";
import { Id } from "@lumkin/api/ids.ts";
import { Icon } from "#components/icons.ts";
import { Stamp } from "#components/stamp.ts";
import { DayPage } from "#components/day-page.ts";
import {
  canAlwaysAllow,
  cardOf,
  cardWords,
  foldedWords,
  recordChoices,
} from "@lumkin/words/cards.ts";
import type { Line } from "@lumkin/words/emails.ts";
import { dayPage, initialOf } from "@lumkin/words/invitations.ts";
import { questionWords } from "@lumkin/words/email-questions.ts";
import { isOver } from "#domain/held.ts";
import { documentOf } from "./documents.ts";
import { AskFlag } from "./ask.ts";
import { Folds } from "./long-words.ts";
import { ShowAll } from "./show-all.ts";
import { locale, words } from "#words.ts";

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
    const question =
      held.question !== null && action.kind === "email"
        ? questionWords(words, action, held.question)
        : held.question;
    const title = `letter-${held.id}`;
    const done = state === "done";
    const line = done ? postmarked : isOver(held);
    const shut = line && !opened;
    const busy = pressedAt === held.changedAt;
    const marks = state === "waiting" || state === "failed" || state === "asked";
    const card = cardOf(words, { locale }, held, before?.action ?? null, showFrom);
    const own = cardWords(words, action);
    const { lines, paragraphs, littleChanged } = card;
    const [first, ...rest] = lines;
    const stamped = action.kind !== "share";
    const long = !stamped || card.title.text.length > longSubject;
    const clamped = stamped && card.title.text.length > longestSubject;
    const folded = !line && !all;
    const onlyChanged = folded && folds && littleChanged;
    const piece = ({ text, changed }: (typeof lines)[number]) =>
      changed && marks ? h.mark(text) : text;
    const facts = (when: ReadonlyArray<Line>, under: ReadonlyArray<Line>) => [
      when.length > 0 && h.div.class("letter-when").children(when.map((each) => h.p(piece(each)))),
      under.length > 0 &&
        h.div.class("letter-under").children(under.map((each) => h.p(piece(each)))),
    ];
    const button = (
      key: string,
      label: string,
      look: "primary" | "quiet" | "undo" | "plain",
      message: typeof LetterMessage.Type,
    ) =>
      h.button
        .key(key)
        .class("button", look !== "plain" && look)
        .attr("type", "button")
        .disabled(busy)
        .on("click", message)
        .children(label);
    const Button = (label: string, press: typeof Press.Type, look: "primary" | "quiet" | "undo") =>
      button(press, label, look, LetterMessage.Pressed({ press }));
    const Choice = (
      label: string,
      choice: typeof ShareAnswer.Type,
      look: "primary" | "quiet" | "plain",
    ) => button(choice, label, look, LetterMessage.Chose({ choice }));
    const status = (text: string) =>
      h.span.key("status").class("letter-status").attr("role", "status").children(text);

    const actions = () => {
      switch (state) {
        case "waiting":
          return [
            Button(own.discard, "discard", "quiet"),
            action.kind === "share" &&
              canAlwaysAllow(action) &&
              Choice(words.buttonsAlwaysAllow, "always", "plain"),
            Button(busy ? own.sending : own.send, "approve", "primary"),
          ];
        case "failed":
          return [
            status(own.failed),
            Button(own.discard, "discard", "quiet"),
            action.kind === "share" &&
              canAlwaysAllow(action) &&
              Choice(words.buttonsAlwaysAllow, "always", "plain"),
            Button(busy ? own.sending : own.sendAgain, "approve", "primary"),
          ];
        case "asked": {
          if (action.kind !== "share") {
            return [];
          }
          const { record, calendar } = recordChoices(words, action);

          return [
            Choice(words.buttonsBack, "back", "quiet"),
            calendar !== null && Choice(calendar, "calendar", "plain"),
            Choice(record, "record", "primary"),
          ];
        }
        case "going":
          return [
            status(own.sending),
            held.answer === null && Button(words.buttonsUndo, "undo", "undo"),
          ];
        case "sending":
          return [status(own.sending)];
        case "done":
          return [!line && status(own.sent)];
        default:
          return [];
      }
    };

    return h.article
      .class(
        "letter",
        !stamped && "stampless",
        line && "over",
        shut && "shut",
        done && "sent",
        !done && line && "unsent",
      )
      .attr("aria-labelledby", title)
      .children(
        line
          ? h.button
              .key("line")
              .class("letter-line")
              .attrs({ type: "button", "aria-expanded": String(opened) })
              .on("click", LetterMessage.ToggledLine())
              .children(
                h.span(done && opened ? own.sent : foldedWords(words, held)),
                Icon(h, ChevronDown),
              )
          : h.p
              .key("first")
              .class("letter-line")
              .children(first !== undefined && piece(first)),
        action.kind !== "share" &&
          h.div
            .key("stamp")
            .class("letter-stamp")
            .children(action.kind === "email" ? Stamp(h) : DayPage(h, dayPage(locale, action))),
        h.div
          .key("page")
          .class("letter-fold", shut && "closed")
          .children(
            h.div.children(
              h.div.class("letter-page").children(
                h.div
                  .class("letter-lines")
                  .children((line ? lines : rest).map((each) => h.p(piece(each)))),
                h.h2
                  .attr("id", title)
                  .class(long && "long", folded && clamped && "clamped")
                  .children(piece(card.title)),
                facts(card.when, card.under),
                card.shown !== null &&
                  h.div
                    .class("letter-shown")
                    .children(
                      card.shown.title !== null &&
                        h.p.class("letter-shown-title").children(card.shown.title),
                      facts(card.shown.when, card.shown.under),
                      card.shown.paragraphs.length > 0 &&
                        h.div
                          .class("letter-text")
                          .children(
                            card.shown.paragraphs.map(({ pieces }) => h.p(pieces.map(piece))),
                          ),
                    ),
                card.guests.length > 0 &&
                  h.ul
                    .class("letter-guests")
                    .children(
                      card.guests.map((guest) =>
                        h.li
                          .key(guest.email)
                          .children(
                            h.span
                              .class("letter-initial")
                              .attr("aria-hidden", "true")
                              .children(initialOf(guest)),
                            h.div.children(
                              guest.name !== "" &&
                                h.p.children(piece({ text: guest.name, changed: guest.changed })),
                              h.p
                                .class("letter-address")
                                .children(piece({ text: guest.email, changed: guest.changed })),
                            ),
                          ),
                      ),
                    ),
                card.alsoTold !== null && h.p.class("letter-also").children(card.alsoTold),
                paragraphs.length > 0 &&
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
              question !== null &&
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
                        question.title !== "" && h.strong(question.title),
                        question.message !== "" &&
                          Markdown.viewBlocks(h, documentOf(question.message), { views }),
                      ),
                    question.choices.map(({ value, label }) =>
                      h.button
                        .key(value)
                        .class(
                          "button",
                          value === "ALLOW_ONCE" && "primary",
                          value === "DENY_ONCE" && "quiet",
                        )
                        .attr("type", "button")
                        .disabled(busy)
                        .on("click", LetterMessage.Chose({ choice: value }))
                        .children(label),
                    ),
                  ),
              failed && h.div.class("letter-flag").children(AskFlag(h, words.cardsFailed)),
              (state !== "asked" || action.kind === "share") &&
                h.div.class("letter-actions").children(...actions()),
            ),
          ),
      );
  },
});

export const Letter = LetterNoDeps.pipe(Component.provide([PressLetter.layer, AnswerLetter.layer]));
