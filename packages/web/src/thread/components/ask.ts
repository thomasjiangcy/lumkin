import { Check, ChevronLeft } from "lucide";
import { Command, Mount, type View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Clock, Duration, Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import { ThreadId } from "#queries/read-thread.ts";

import { Icon } from "#components/icons.ts";
import { words } from "#words.ts";

export const AskHead = <M>(
  h: Html.H<M>,
  head: {
    readonly id: string;
    readonly mark: View.Children<M, never>[number];
    readonly badge?: View.Content<M, never>;
    readonly title: View.Children<M, never>[number];
    readonly back?: M | false;
    readonly disabled?: boolean;
  },
  ...said: View.Children<M, never>
) =>
  h.div.class("ask-head").children(
    head.back !== undefined &&
      head.back !== false &&
      h.button
        .class("ask-back", "reach")
        .attrs({ type: "button", "aria-label": words.buttonsBack })
        .disabled(head.disabled ?? false)
        .on("click", head.back)
        .children(Icon(h, ChevronLeft)),
    h.span.class("ask-mark").children(head.mark, head.badge),
    h.div
      .class("ask-words")
      .children(h.p.class("ask-title").attr("id", head.id).children(head.title), ...said),
  );

export const Out = <M>(h: Html.H<M>, href: string, label: string) =>
  h.a.class("out").attrs({ href, target: "_blank", rel: "noreferrer" }).children(label);

export const AskFlag = <M>(h: Html.H<M>, flag: string | null) =>
  flag !== null && h.p.class("ask-flag").attr("role", "alert").children(flag);

export const Loading = <M>(h: Html.H<M>) => h.div.attr("hidden", "");

export const Unread = <M>(
  h: Html.H<M>,
  options: {
    readonly id: string;
    readonly mark: View.Children<M, never>[number];
    readonly title: string;
    readonly retrying: boolean;
    readonly retry: M;
    readonly notNow: View.Content<M, never>;
  },
) =>
  h.div
    .class("ask", "paper")
    .attrs({ "aria-labelledby": options.id })
    .children(
      AskHead(h, options, AskFlag(h, words.cardsUnanswered)),
      h.div.class("ask-actions").children(
        options.notNow,
        h.button
          .class("button", "primary")
          .attr("type", "button")
          .disabled(options.retrying)
          .on("click", options.retry)
          .children(options.retrying ? words.buttonsTrying : words.buttonsTryAgain),
      ),
    );

export const NotNow = <M>(
  h: Html.H<M>,
  options: {
    readonly label?: string;
    readonly disabled: boolean;
    readonly declining: boolean;
    readonly click: M;
  },
) =>
  h.button
    .class("button", "quiet")
    .attr("type", "button")
    .disabled(options.disabled)
    .on("click", options.click)
    .children(options.declining ? words.buttonsSkipping : (options.label ?? words.buttonsNotNow));

export const Connected = <M>(h: Html.H<M>) =>
  h.div
    .class("ask-actions")
    .children(
      h.span
        .class("connected")
        .attr("role", "status")
        .children(Icon(h, Check), words.buttonsConnected),
    );

export const KeyFields = <M>(
  h: Html.H<M>,
  options: {
    readonly fields: ReadonlyArray<{
      readonly name: string;
      readonly shown?: boolean;
      readonly value: string;
      readonly update: (text: string) => M;
      readonly above?: View.Children<M, never>;
      readonly below?: View.Children<M, never>;
    }>;
    readonly disabled: boolean;
    readonly flag: string | null;
  },
) =>
  h.div.class("key-fields").children(
    ...options.fields.map(({ name, shown, value, update, above = [], below = [] }) => {
      const input = h.input
        .class("ask-key")
        .attrs({
          type: shown ? "text" : "password",
          placeholder: name,
          "aria-label": name,
          autocomplete: "off",
          spellcheck: "false",
        })
        .value(value)
        .disabled(options.disabled)
        .on("input", ({ value }) => update(value));

      return above.length + below.length === 0
        ? input
        : h.div.class("key-field").children(...above, input, ...below);
    }),
    AskFlag(h, options.flag),
    h.p.class("ask-note").children(words.cardsKeptEncrypted),
  );

export const Download = Schema.Struct({ received: Schema.Number, total: Schema.Number });

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

export const downloadWords = ({ received, total }: typeof Download.Type) =>
  words.cardsDownloading({
    received: String(megabytes(received)),
    total: String(megabytes(total)),
  });

export const DownloadBar = <M>(h: Html.H<M>, download: typeof Download.Type | undefined) =>
  h.progress.class("download").attrs({
    max: String(download?.total ?? 1),
    ...(download === undefined ? {} : { value: String(download.received) }),
    "aria-label": words.cardsDownload,
  });

export class DeclineAsk extends Command.Service<DeclineAsk>()("thread/DeclineAsk", {
  args: { thread: ThreadId, toolCallId: Schema.String },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      (lumkin) =>
        ({ thread, toolCallId }) =>
          lumkin.threads.decline({ params: { id: thread, toolCallId } }).pipe(
            Effect.catchTag("NotFound", () => Effect.void),
            Effect.match({ onSuccess: () => true, onFailure: () => false }),
          ),
    ),
  );
}

export const Lapses = Mount.makeStream(
  "Lapses",
  { args: { expiresAt: Schema.Int } },
  (_element: HTMLElement, { expiresAt }) =>
    Stream.fromEffect(
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Effect.sleep(Duration.millis(Math.max(0, expiresAt - now))),
      ),
    ),
);
