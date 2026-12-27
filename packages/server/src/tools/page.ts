import type { Page } from "@lumkin/api/events.ts";

const longestTitle = 200;

export const pageAt = (url: string, title: string | null | undefined): typeof Page.Type => {
  const shown = Array.from(title?.trim().toWellFormed() ?? "")
    .slice(0, longestTitle)
    .join("");

  return shown === "" ? { url } : { url, title: shown };
};
