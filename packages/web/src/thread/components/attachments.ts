import { AudioLines, File, Film, X } from "lucide";
import { Icon } from "#components/icons.ts";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { awaitsFile, Dimensions, isAudio, isVideo } from "@lumkin/api/content.ts";
import type { Attachment } from "#domain/thread.ts";
import { AudioPlayer } from "./audio-player.ts";
import type { Clock } from "./clock.ts";
import { DownloadCard, FileWords, kindOf, sizeOf } from "./file-card.ts";
import { aboutWords } from "./file-notes.ts";
import { VideoPlayer } from "./video-player.ts";
import { words } from "#words.ts";

const Upload = Schema.TaggedUnion({
  Uploading: { progress: Schema.Finite, preview: Schema.NullOr(Schema.String) },
  Uploaded: { hash: Schema.String, dimensions: Schema.optionalKey(Dimensions) },
  Failed: { failure: Schema.String },
});

export const Attached = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  upload: Upload,
});
export type Attached = typeof Attached.Type;

export const pictures = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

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
  const name =
    file.name ?? (audio ? words.filesAudio : video ? words.filesVideo : words.filesUntitled);
  const kind = kindOf(file.mediaType, file.name, file.seconds);

  if (!("hash" in file)) {
    return h.span
      .key(key)
      .class("file", "paper")
      .attr("title", name)
      .children(
        h.span.class("file-mark").children(Icon(h, audio ? AudioLines : video ? Film : File)),
        FileWords(
          h,
          name,
          `${kind} · ${waiting && awaitsFile(file) ? words.filesDownloading : words.filesNotDownloaded}`,
        ),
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
        .attrs({
          href,
          target: "_blank",
          rel: "noopener",
          "aria-label": words.buttonsOpen({ name }),
        })
        .children(h.img.attrs({ src: href, alt: name, loading: "lazy" }))
    : DownloadCard(h, { hash: file.hash, name, below }).key(key);
};

const pictureOf = ({ mediaType, upload }: Attached) => {
  switch (upload._tag) {
    case "Uploading":
      return upload.preview;
    case "Uploaded":
      return pictures.has(mediaType) ? `/files/${upload.hash}` : null;
    case "Failed":
      return null;
  }
};

export const AttachedFile = <M>(h: Html.H<M>, file: Attached, removed: (key: string) => M) => {
  const { upload } = file;
  const uploading = upload._tag === "Uploading";
  const failed = upload._tag === "Failed";
  const picture = pictureOf(file);

  return h.div
    .key(file.key)
    .class(
      "attached",
      picture === null ? "file" : "picture",
      uploading && "uploading",
      failed && "unattached",
    )
    .attr("title", file.name)
    .children(
      picture !== null
        ? h.img.attrs({ src: picture, alt: file.name })
        : [
            h.span.class("file-mark").children(Icon(h, File)),
            FileWords(
              h,
              file.name,
              failed
                ? upload.failure
                : `${kindOf(file.mediaType, file.name)} · ${sizeOf(file.size)}`,
              failed,
            ),
          ],
      uploading &&
        h.span
          .class("progress")
          .attrs({
            role: "progressbar",
            "aria-label": words.filesUploadingNamed({ name: file.name }),
          })
          .style({ "--progress": String(upload.progress) }),
      h.button
        .class("remove", "reach")
        .attrs({ type: "button", "aria-label": words.filesRemove({ name: file.name }) })
        .on("click", removed(file.key))
        .children(Icon(h, X)),
    );
};
