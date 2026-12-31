import { extname } from "node:path";

import { Option } from "effect";

const bytesOf = (text: string) => Array.from(text, (character) => character.charCodeAt(0));

const startsWith = (head: Uint8Array, bytes: ReadonlyArray<number>, at = 0) =>
  bytes.every((byte, index) => head[at + index] === byte);

const heicBrands = ["heic", "heix", "heim", "heis"];

export const mediaTypeOf = (head: Uint8Array) =>
  startsWith(head, [0x89, ...bytesOf("PNG\r\n\u001a\n")])
    ? Option.some("image/png")
    : startsWith(head, [0xff, 0xd8, 0xff])
      ? Option.some("image/jpeg")
      : startsWith(head, bytesOf("GIF87a")) || startsWith(head, bytesOf("GIF89a"))
        ? Option.some("image/gif")
        : startsWith(head, bytesOf("RIFF")) && startsWith(head, bytesOf("WEBP"), 8)
          ? Option.some("image/webp")
          : startsWith(head, bytesOf("%PDF-"))
            ? Option.some("application/pdf")
            : heicBrands.some((brand) => startsWith(head, bytesOf(`ftyp${brand}`), 4))
              ? Option.some("image/heic")
              : Option.none();

const named = new Map([
  [".aac", "audio/aac"],
  [".csv", "text/csv"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  [".flac", "audio/flac"],
  [".heic", "image/heic"],
  [".heif", "image/heif"],
  [".html", "text/html"],
  [".json", "application/json"],
  [".m4a", "audio/mp4"],
  [".md", "text/markdown"],
  [".mov", "video/quicktime"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".ogg", "audio/ogg"],
  [".pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain"],
  [".wav", "audio/wav"],
  [".webm", "video/webm"],
  [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".zip", "application/zip"],
]);

export const mediaTypeNamed = (name: string) =>
  named.get(extname(name).toLowerCase()) ?? "application/octet-stream";
