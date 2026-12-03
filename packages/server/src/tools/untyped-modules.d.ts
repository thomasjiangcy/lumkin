declare module "@joplin/turndown-plugin-gfm" {
  import type TurndownService from "turndown";

  export const gfm: TurndownService.Plugin;
}

declare module "@mixmark-io/domino" {
  export const createDocument: (html: string) => {
    readonly querySelectorAll: (selectors: string) => Iterable<{ readonly remove: () => void }>;
  };
}
