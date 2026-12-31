import { ArrowUpRight, KeyRound } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { CredentialsAsked, CredentialValue } from "@lumkin/api/credentials.ts";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { language, words } from "#words.ts";
import { AskFlag, AskHead, DeclineAsk, KeyFields, NotNow } from "./ask.ts";

const Failure = Schema.Literals(["refused", "failed"]);
const Values = Schema.Record(Schema.String, Schema.String);

export const CredentialsAskMessage = UiSchema.TaggedEnum({
  UpdatedValue: { variable: Schema.String, text: Schema.String },
  RequestedGive: {},
  SucceededGiveCredentials: {},
  FailedGiveCredentials: {},
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

export class GiveCredentials extends Command.Service<GiveCredentials>()("thread/GiveCredentials", {
  args: { thread: ThreadId, toolCallId: Schema.String, values: Values },
  success: CredentialsAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      (lumkin) =>
        ({ thread, toolCallId, values }) =>
          lumkin.credentials
            .give({
              params: { id: thread, toolCallId },
              payload: {
                values: Object.fromEntries(
                  Object.entries(values).map(([variable, value]) => [
                    variable,
                    Redacted.make(value.trim()),
                  ]),
                ),
              },
            })
            .pipe(
              Effect.catchTag("NotFound", () => Effect.void),
              Effect.match({
                onSuccess: () => CredentialsAskMessage.SucceededGiveCredentials(),
                onFailure: () => CredentialsAskMessage.FailedGiveCredentials(),
              }),
            ),
    ),
  );
}

const isMissing = ({ credentials }: typeof CredentialsAsked.Type, values: typeof Values.Type) =>
  credentials.some(
    ({ asksFor, variable }) => asksFor === "value" && (values[variable] ?? "").trim() === "",
  );

const unsendable = ({ credentials }: typeof CredentialsAsked.Type, values: typeof Values.Type) =>
  credentials.find(
    ({ asksFor, variable }) =>
      asksFor === "value" && !Schema.is(CredentialValue)((values[variable] ?? "").trim()),
  );

export const CredentialsAskNoDeps = Html.component({
  name: "CredentialsAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    title: Schema.String,
    asked: CredentialsAsked,
  }),
  model: Schema.Struct({
    values: Values,
    giving: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: CredentialsAskMessage,
}).make({
  init: ($) => $.set({ values: {}, giving: false, declining: false, failure: null }),
  update: {
    UpdatedValue: ($, { variable, text }) =>
      $.evolve({ values: { ...$.model.values, [variable]: text }, failure: null }),
    RequestedGive: ($) => {
      const { thread, toolCallId, asked } = $.props;
      const { values, giving, declining } = $.model;

      if (giving || declining || isMissing(asked, values)) {
        return $.model;
      }
      return unsendable(asked, values) !== undefined
        ? $.evolve({ failure: "refused" })
        : $.evolve({ giving: true, failure: null }).run(
            GiveCredentials.make({ thread, toolCallId, values }),
          );
    },
    SucceededGiveCredentials: ($) => $.evolve({ values: {}, giving: false }),
    FailedGiveCredentials: ($) => $.evolve({ giving: false, failure: "failed" }),
    RequestedDecline: ($) =>
      $.model.giving || $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }).pipe(
              Command.map((declined) => CredentialsAskMessage.FinishedDecline({ declined })),
            ),
          ),
    FinishedDecline: ($, { declined }) =>
      declined ? $.evolve({ declining: false }) : $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { values, giving, declining, failure }) => {
    const { asked, title } = h.props;
    const id = `${h.props.id}-title`;
    const busy = giving || declining;
    const wrong = failure === "refused" ? unsendable(asked, values) : undefined;
    const flag =
      wrong !== undefined
        ? words.credentialsCardRefused({ name: wrong.name })
        : failure === null
          ? null
          : words.cardsFailed;
    const listed = new Intl.ListFormat(language);
    const fields = asked.credentials.filter(({ asksFor }) => asksFor === "value");
    const accept = fields.length === 0 ? words.buttonsAllow : words.buttonsSave;

    return h.form
      .class("ask", "paper", wrong !== undefined && fields.length === 1 && "rejected")
      .attrs({ "aria-labelledby": id })
      .on("submit", CredentialsAskMessage.RequestedGive())
      .children(
        AskHead(
          h,
          { id, mark: Icon(h, KeyRound), title },
          h.p.class("ask-facts").children(asked.message),
          ...asked.credentials
            .filter(({ asksFor }) => asksFor === "addresses")
            .map(({ name, addresses }) =>
              h.p
                .class("ask-facts")
                .children(
                  words.credentialsCardAlsoSentTo({ name, addresses: listed.format(addresses) }),
                ),
            ),
          asked.group !== undefined &&
            h.p
              .class("ask-facts")
              .children(words.credentialsCardForGroup({ group: asked.group.name })),
          fields.length === 0 && AskFlag(h, flag),
        ),
        fields.length > 0 &&
          KeyFields(h, {
            fields: fields.map(({ variable, name, addresses, help, page }) => ({
              name: words.credentialsCardPaste({ name }),
              value: values[variable] ?? "",
              update: (text) => CredentialsAskMessage.UpdatedValue({ variable, text }),
              above: [
                help !== undefined && h.p.class("ask-note").children(help),
                page !== undefined &&
                  h.a
                    .class("out", "ask-note")
                    .attrs({ href: page, target: "_blank", rel: "noreferrer" })
                    .children(
                      words.credentialsCardGetIt({ host: new URL(page).host }),
                      Icon(h, ArrowUpRight).class("external"),
                    ),
              ],
              below: [
                h.p
                  .class("ask-note")
                  .children(
                    words.credentialsCardOnlySentTo({ addresses: listed.format(addresses) }),
                  ),
              ],
            })),
            disabled: busy,
            flag,
          }),
        h.div.class("ask-actions").children(
          NotNow(h, { disabled: busy, declining, click: CredentialsAskMessage.RequestedDecline() }),
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(busy || isMissing(asked, values))
            .children(giving ? words.buttonsSaving : accept),
        ),
      );
  },
});

export const CredentialsAsk = CredentialsAskNoDeps.pipe(
  Component.provide([GiveCredentials.layer, DeclineAsk.layer]),
);
