import { AudioLines, File, X } from "lucide";
import { Icon } from "#components/icons.ts";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { maxUploadBytes } from "@lumkin/api";
import { awaitsWords, isAudio, lengthOf } from "@lumkin/api/content.ts";
import type { Attachment } from "#domain/thread.ts";
import { AudioPlayer } from "./audio-player.ts";

export const Attached = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  preview: Schema.NullOr(Schema.String),
  progress: Schema.NullOr(Schema.Finite),
  hash: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.String),
});
export type Attached = typeof Attached.Type;

export const pictures = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export const tooLarge = `Too large: at most ${maxUploadBytes / 1024 ** 3} GB`;

const sizeOf = (bytes: number) =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1_000_000
      ? `${Math.round(bytes / 1000)} KB`
      : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;

const kindOf = (mediaType: string, name: string | undefined) => {
  const extension = name?.includes(".") ? name.split(".").at(-1)?.toUpperCase() : undefined;

  return mediaType === "application/pdf"
    ? "PDF"
    : (extension ?? (mediaType.startsWith("text/") ? "Text" : "File"));
};

const FileWords = <M>(h: Html.H<M>, name: string, below: string, failed = false) =>
  h.span
    .class("file-words")
    .children(
      h.span.class("file-name").children(name),
      h.span.class("file-meta", failed && "unattached").children(below),
    );

const aboutWords = (file: Attachment, waiting: boolean) => {
  if (awaitsWords(file)) {
    return waiting ? "Listening…" : null;
  }
  const transcript = "hash" in file ? file.transcript : undefined;

  return transcript === undefined
    ? null
    : "text" in transcript
      ? transcript.text === ""
        ? "No words in this"
        : null
      : transcript.missing === "not-connected"
        ? "Not listened to yet"
        : "Couldn't be listened to";
};

export const SentFile = <M>(h: Html.H<M>, file: Attachment, waiting = false) => {
  const audio = isAudio(file.mediaType);
  const name = file.name ?? (audio ? "Audio" : "Untitled");
  const kind =
    file.seconds === undefined ? kindOf(file.mediaType, file.name) : lengthOf(file.seconds);

  if (!("hash" in file)) {
    return h.span
      .class("file", "paper")
      .attr("title", name)
      .children(
        h.span.class("file-mark").children(Icon(h, audio ? AudioLines : File)),
        FileWords(h, name, `${kind} · not downloaded`),
      );
  }
  if (audio) {
    return AudioPlayer(h, {
      key: file.hash,
      props: {
        hash: file.hash,
        name: file.name ?? null,
        seconds: file.seconds ?? null,
        words:
          file.transcript !== undefined && "text" in file.transcript && file.transcript.text !== ""
            ? file.transcript.text
            : null,
        note: aboutWords(file, waiting),
      },
    });
  }
  const href = `/files/${file.hash}`;

  return pictures.has(file.mediaType)
    ? h.a
        .key(file.hash)
        .class("shot")
        .attrs({ href, target: "_blank", rel: "noopener", "aria-label": `Open ${name}` })
        .children(h.img.attrs({ src: href, alt: name, loading: "lazy" }))
    : h.a
        .key(file.hash)
        .class("file", "paper")
        .attrs({
          href: `${href}?name=${encodeURIComponent(name)}`,
          download: name,
          title: name,
          "aria-label": `Download ${name}`,
        })
        .children(
          h.span.class("file-mark").children(Icon(h, File)),
          FileWords(h, name, `${kind} · ${sizeOf(file.size)}`),
        );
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
        .class("remove")
        .attrs({ type: "button", "aria-label": `Remove ${file.name}` })
        .on("click", removed(file.key))
        .children(Icon(h, X)),
    );
};
