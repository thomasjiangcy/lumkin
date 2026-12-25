import { AudioLines, Check } from "lucide";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { localModel } from "@lumkin/api/connections/local-transcription.ts";
import { Icon } from "#components/icons.ts";
import { AskFlag, AskHead, Download, DownloadBar, downloadWords } from "./ask.ts";
import { words } from "#words.ts";

export const LocalTranscription = Schema.Struct({
  state: Schema.Literals(["absent", "downloading", "failed", "unused", "starting", "ready"]),
  download: Schema.optionalKey(Download),
});

const Out = <M>(h: Html.H<M>, href: string, words: string) =>
  h.a.class("out").attrs({ href, target: "_blank", rel: "noreferrer" }).children(words);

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
      ? [
          "Runs free on your server, in ",
          Out(h, localModel.languagesPage, localModel.languages),
          ".",
        ]
      : [
          state === "failed"
            ? "The download stopped"
            : !downloading
              ? "On your server"
              : download === undefined
                ? "Downloading…"
                : downloadWords(download),
        ];

  return h.div
    .key("local")
    .class("ask", "paper", "transcription-ask")
    .attrs({ "aria-labelledby": title })
    .children(
      AskHead(
        h,
        { id: title, mark: Icon(h, AudioLines), title: "Let Lumkin transcribe audio" },
        AskFlag(h, options.flag),
      ),
      h.div.class("ask-row").children(
        h.div.class("plan").children(
          h.span.class("plan-text").children(
            h.span
              .class("plan-name")
              .children(
                Out(h, localModel.page, localModel.name),
                state === "absent" && h.span.class("recommended").children("Recommended"),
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
            ? h.span.class("connected").attr("role", "status").children(Icon(h, Check), "Ready")
            : h.button
                .class("button", "primary")
                .attr("type", "button")
                .disabled(state === "starting" || options.declining)
                .on("click", options.choose)
                .children(
                  state === "absent"
                    ? "Download"
                    : state === "failed"
                      ? "Try again"
                      : state === "unused"
                        ? "Use it"
                        : "Starting…",
                ),
      ),
      state !== "ready" &&
        h.div.class("ask-actions").children(
          h.button
            .class("ask-other", "reach")
            .attr("type", "button")
            .disabled(state === "starting" || options.declining)
            .on("click", options.useCloudflare)
            .children("Or use Cloudflare for more languages"),
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(state === "starting" || options.declining)
            .on("click", downloading ? options.cancel : options.decline)
            .children(
              downloading
                ? "Cancel"
                : options.declining
                  ? words.buttonsSkipping
                  : words.buttonsNotNow,
            ),
        ),
    );
};
