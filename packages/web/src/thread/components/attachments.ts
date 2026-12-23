import { AudioLines, File, Film, X } from "lucide";
import { Icon } from "#components/icons.ts";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { maxUploadBytes } from "@lumkin/api";
import { awaitsWords, Dimensions, isAudio, isVideo } from "@lumkin/api/content.ts";
import type { Attachment } from "#domain/thread.ts";
import { AudioPlayer } from "./audio-player.ts";
import { type Clock, timeOf } from "./clock.ts";
import { DownloadCard, FileWords, kindOf, sizeOf } from "./file-card.ts";
import { VideoPlayer } from "./video-player.ts";

export const Attached = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  preview: Schema.NullOr(Schema.String),
  progress: Schema.NullOr(Schema.Finite),
  hash: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.String),
  dimensions: Schema.optionalKey(Dimensions),
});
export type Attached = typeof Attached.Type;

export const pictures = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export const tooLarge = `Too large: at most ${maxUploadBytes / 1024 ** 3} GB`;

export const aboutWords = (file: Attachment, waiting: boolean, clock: Clock) => {
  if (awaitsWords(file)) {
    return waiting ? "Listening…" : null;
  }
  const transcript = "hash" in file ? file.transcript : undefined;

  if (transcript === undefined) {
    return null;
  }
  if ("text" in transcript) {
    return transcript.text === "" ? "No words in this" : null;
  }
  const { missing, until } = transcript;

  if (missing === "not-connected") {
    return "Not listened to yet";
  }
  if (missing === "used-up" && until === undefined) {
    return "Limit reached";
  }
  return until !== undefined && until > clock.now
    ? `Can't listen until ${timeOf(until, clock)}`
    : "Couldn't be listened to";
};

export const SentFile = <M>(
  h: Html.H<M>,
  file: Attachment,
  {
    key,
    clock,
    waiting,
  }: { readonly key: string; readonly clock: Clock; readonly waiting: boolean },
) => {
  const audio = isAudio(file.mediaType);
  const video = isVideo(file.mediaType);
  const name = file.name ?? (audio ? "Audio" : video ? "Video" : "Untitled");
  const kind = kindOf(file.mediaType, file.name, file.seconds);

  if (!("hash" in file)) {
    return h.span
      .key(key)
      .class("file", "paper")
      .attr("title", name)
      .children(
        h.span.class("file-mark").children(Icon(h, audio ? AudioLines : video ? Film : File)),
        FileWords(h, name, `${kind} · not downloaded`),
      );
  }
  const said = {
    words:
      file.transcript !== undefined && "text" in file.transcript && file.transcript.text !== ""
        ? file.transcript.text
        : null,
    note: aboutWords(file, waiting, clock),
  };

  if (audio) {
    return AudioPlayer(h, {
      key,
      props: {
        hash: file.hash,
        name: file.name ?? null,
        seconds: file.seconds ?? null,
        ...said,
      },
    });
  }
  const below = `${kind} · ${sizeOf(file.size)}`;

  if (video) {
    return VideoPlayer(h, {
      key,
      props: {
        hash: file.hash,
        name: file.name ?? null,
        seconds: file.seconds ?? null,
        dimensions: file.dimensions ?? null,
        below,
        ...said,
      },
    });
  }
  const href = `/files/${file.hash}`;

  return pictures.has(file.mediaType)
    ? h.a
        .key(key)
        .class("shot")
        .attrs({ href, target: "_blank", rel: "noopener", "aria-label": `Open ${name}` })
        .children(h.img.attrs({ src: href, alt: name, loading: "lazy" }))
    : DownloadCard(h, { hash: file.hash, name, below }).key(key);
};

export const AttachedFile = <M>(h: Html.H<M>, file: Attached, removed: (key: string) => M) => {
  const uploading = file.progress !== null;
  const failed = file.failure !== null;
  const shownAsPicture = file.preview !== null && !failed;

  return h.div
    .key(file.key)
    .class(
      "attached",
      shownAsPicture ? "picture" : "file",
      uploading && "uploading",
      failed && "unattached",
    )
    .attr("title", file.name)
    .children(
      shownAsPicture
        ? h.img.attrs({ src: file.preview ?? "", alt: file.name })
        : [
            h.span.class("file-mark").children(Icon(h, File)),
            FileWords(
              h,
              file.name,
              file.failure ?? `${kindOf(file.mediaType, file.name)} · ${sizeOf(file.size)}`,
              failed,
            ),
          ],
      uploading &&
        h.span
          .class("progress")
          .attrs({ role: "progressbar", "aria-label": `Uploading ${file.name}` })
          .style({ "--progress": String(file.progress) }),
      h.button
        .class("remove", "reach")
        .attrs({ type: "button", "aria-label": `Remove ${file.name}` })
        .on("click", removed(file.key))
        .children(Icon(h, X)),
    );
};
