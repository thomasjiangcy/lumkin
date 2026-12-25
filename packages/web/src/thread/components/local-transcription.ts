import { AudioLines, Check } from "lucide";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { localModel } from "@lumkin/api/connections/local-transcription.ts";
import { Icon } from "#components/icons.ts";
import { AskFlag, AskHead, Download, DownloadBar, downloadWords } from "./ask.ts";
import { around, gap } from "@lumkin/words/around.ts";
import { words } from "#words.ts";

export const LocalTranscription = Schema.Struct({
  state: Schema.Literals(["absent", "downloading", "failed", "unused", "starting", "ready"]),
  download: Schema.optionalKey(Download),
});

const Out = <M>(h: Html.H<M>, href: string, label: string) =>
  h.a.class("out").attrs({ href, target: "_blank", rel: "noreferrer" }).children(label);

export const LocalTranscriptionAsk = <M>(
  h: Html.H<M>,
  title: string,
  { state, download }: typeof LocalTranscription.Type,
  options: {
    readonly flag: string | null;
    readonly declining: boolean;
    readonly choose: M;
    readonly cancel: M;
    readonly useCloudflare: M;
    readonly decline: M;
  },
) => {
  const downloading = state === "downloading";
  const status =
    state === "absent"
      ? around(
          words.transcriptionCardRunsFree({ languages: gap }),
          Out(h, localModel.languagesPage, words.transcriptionCardLanguages),
        )
      : [
          state === "failed"
            ? words.transcriptionCardStopped
            : !downloading
              ? words.transcriptionCardOnServer
              : download === undefined
                ? words.buttonsDownloading
                : downloadWords(download),
        ];

  return h.div
    .key("local")
    .class("ask", "paper", "transcription-ask")
    .attrs({ "aria-labelledby": title })
    .children(
      AskHead(
        h,
        { id: title, mark: Icon(h, AudioLines), title: words.cardsTranscription },
        AskFlag(h, options.flag),
      ),
      h.div.class("ask-row").children(
        h.div.class("plan").children(
          h.span.class("plan-text").children(
            h.span
              .class("plan-name")
              .children(
                Out(h, localModel.page, localModel.name),
                state === "absent" &&
                  h.span.class("recommended").children(words.transcriptionCardRecommended),
              ),
            h.span
              .class("plan-status", state === "failed" && "flagged")
              .attr("role", "status")
              .children(...status),
          ),
        ),
        downloading
          ? DownloadBar(h, download)
          : state === "ready"
            ? h.span
                .class("connected")
                .attr("role", "status")
                .children(Icon(h, Check), words.buttonsReady)
            : h.button
                .class("button", "primary")
                .attr("type", "button")
                .disabled(state === "starting" || options.declining)
                .on("click", options.choose)
                .children(
                  state === "absent"
                    ? words.cardsDownload
                    : state === "failed"
                      ? words.buttonsTryAgain
                      : state === "unused"
                        ? words.buttonsUseIt
                        : words.buttonsStarting,
                ),
      ),
      state !== "ready" &&
        h.div.class("ask-actions").children(
          h.button
            .class("ask-other", "reach")
            .attr("type", "button")
            .disabled(state === "starting" || options.declining)
            .on("click", options.useCloudflare)
            .children(words.transcriptionCardOrCloudflare),
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(state === "starting" || options.declining)
            .on("click", downloading ? options.cancel : options.decline)
            .children(
              downloading
                ? words.buttonsCancel
                : options.declining
                  ? words.buttonsSkipping
                  : words.buttonsNotNow,
            ),
        ),
    );
};
