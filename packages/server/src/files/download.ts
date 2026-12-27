import { Effect, Option, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { FileStore } from "./store.ts";
import { findFile } from "./uploads.ts";

export const unableToRun = {
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
};

export const dispositionOf = (shown: "inline" | "attachment", name: string | undefined) =>
  name === undefined ? shown : `${shown}; filename*=UTF-8''${encodeURIComponent(name)}`;

const shownInPlace = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const partOf = (range: string | undefined, size: number) => {
  const [, from = "", to = ""] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1);

  return (from === "" && to === "") || start > end ? undefined : { start, end };
};

export const download = Effect.fn("files.download")(function* (
  { hash, name }: { readonly hash: string; readonly name?: string | undefined },
  cacheControl: string,
) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const store = yield* FileStore;

  return Option.map(yield* findFile(hash), ({ mediaType, size }) => {
    const part = partOf(headers["range"], size);
    const disposition = shownInPlace.has(mediaType) ? "inline" : "attachment";
    const contents = store.get(
      hash,
      part && { offset: part.start, bytesToRead: part.end - part.start + 1 },
    );

    return HttpServerResponse.stream(Stream.orDie(contents), {
      status: part === undefined ? 200 : 206,
      contentType: mediaType,
      contentLength: part === undefined ? size : part.end - part.start + 1,
      headers: {
        "accept-ranges": "bytes",
        ...(part && { "content-range": `bytes ${part.start}-${part.end}/${size}` }),
        "content-disposition": dispositionOf(disposition, name),
        ...unableToRun,
        "cache-control": cacheControl,
      },
    });
  });
});
