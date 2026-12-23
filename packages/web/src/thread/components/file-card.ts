import { File } from "lucide";
import type { Html } from "@effect/ui/html";

import { lengthOf } from "@lumkin/api/content.ts";
import { Icon } from "#components/icons.ts";

export const sizeOf = (bytes: number) =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1_000_000
      ? `${Math.round(bytes / 1000)} KB`
      : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;

export const kindOf = (mediaType: string, name?: string, seconds?: number) => {
  if (seconds !== undefined) {
    return lengthOf(seconds);
  }
  const extension = name?.includes(".") ? name.split(".").at(-1)?.toUpperCase() : undefined;

  return mediaType === "application/pdf"
    ? "PDF"
    : (extension ?? (mediaType.startsWith("text/") ? "Text" : "File"));
};

export const FileWords = <M>(h: Html.H<M>, name: string, below: string, failed = false) =>
  h.span
    .class("file-words")
    .children(
      h.span.class("file-name").children(name),
      h.span.class("file-meta", failed && "unattached").children(below),
    );

export const DownloadCard = <M>(
  h: Html.H<M>,
  file: { readonly hash: string; readonly name: string; readonly below: string },
  mark = File,
) =>
  h.a
    .key(file.hash)
    .class("file", "paper")
    .attrs({
      href: `/files/${file.hash}?name=${encodeURIComponent(file.name)}`,
      download: file.name,
      title: file.name,
      "aria-label": `Download ${file.name}`,
    })
    .children(
      h.span.class("file-mark").children(Icon(h, mark)),
      FileWords(h, file.name, file.below),
    );
