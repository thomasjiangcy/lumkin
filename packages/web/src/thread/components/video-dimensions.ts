import { Effect } from "effect";

import type { Dimensions } from "@lumkin/api/content.ts";

export const dimensionsOf = (hash: string) =>
  Effect.callback<typeof Dimensions.Type | undefined>((resume) => {
    const video = document.createElement("video");
    const found = () => {
      const { videoWidth: width, videoHeight: height } = video;
      resume(Effect.succeed(width > 0 && height > 0 ? { width, height } : undefined));
    };

    video.addEventListener("loadedmetadata", found);
    video.addEventListener("error", found);
    video.preload = "metadata";
    video.src = `/files/${hash}`;

    return Effect.sync(() => video.removeAttribute("src"));
  }).pipe(Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.succeed(undefined) }));
