import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { maxUploadBytes } from "@lumkin/api";
import type { Attachment } from "#domain/conversation.ts";

/** A file attached to the message being written. */
export const Attached = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  // A picture's own pixels, shown while it's attached.
  preview: Schema.NullOr(Schema.String),
  // How much of it the server has, from 0 to 1, until it has it all.
  progress: Schema.NullOr(Schema.Finite),
  hash: Schema.NullOr(Schema.String),
  // Why it couldn't be attached, such as being too large.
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

const Page = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M9 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6L9 2Zm0 0v4h4",
        stroke: "currentColor",
        "stroke-width": "1.3",
        "stroke-linejoin": "round",
      }),
    );

const Cross = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ width: "10", height: "10", viewBox: "0 0 10 10", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M2 2l6 6M8 2 2 8",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
      }),
    );

/** A file's name, and what kind it is and how big, or what went wrong. */
const FileWords = <M>(h: Html.H<M>, name: string, below: string, failed = false) =>
  h.span
    .class("file-words")
    .children(
      h.span.class("file-name").children(name),
      h.span.class("file-meta", failed && "unattached").children(below),
    );

/** A file in a message sent: a picture opens full size, anything else downloads. */
export const SentFile = <M>(h: Html.H<M>, file: Attachment) => {
  const href = `/files/${file.hash}`;
  const name = file.name ?? "Untitled";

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
          h.span.class("file-mark").children(Page(h)),
          FileWords(h, name, `${kindOf(file.mediaType, file.name)} · ${sizeOf(file.size)}`),
        );
};

/** A file attached to the message being written: on its way up, up, or turned down. */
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
            h.span.class("file-mark").children(Page(h)),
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
        .children(Cross(h)),
    );
};
