import type { NookResult } from "@lumkin/api/events.ts";
import type { Words } from "@lumkin/words/en.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { failureWordsAt } from "#external/failures.ts";
import { escaped, headed } from "#external/markdown.ts";

export const nookWords = (
  words: Words,
  { name, state, text, link, error }: Omit<typeof NookResult.Type, "id" | "threadId">,
  now: number,
) => {
  switch (state) {
    case "asking":
      return headed(name, text);
    case "published":
      return [text, link === undefined ? "" : `[${escaped(words.nooksOpen({ name }))}](${link})`]
        .filter((said) => said !== "")
        .join("\n\n");
    case "failed": {
      const { said, wait } = failureWordsAt(words, error ?? null, now);
      const failed = inTurn(
        words,
        words.failuresRun({ name }),
        error === undefined ? null : said,
        wait,
      );

      return [escaped(failed), text].filter((said) => said !== "").join("\n\n");
    }
  }
};
