import type { AboutNook } from "@lumkin/api/events.ts";
import type { Words } from "@lumkin/words/en.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { failureWordsAt } from "#external/failures.ts";
import { escaped, headed } from "./format.ts";

export const nookWords = (
  words: Words,
  { id, name, state, error }: typeof AboutNook.Type,
  text: string,
  origin: string,
  now: number,
) => {
  switch (state) {
    case "asking":
      return headed(name, text);
    case "published":
      return [text, `[${escaped(words.nooksOpen({ name }))}](${origin}/nooks/${id})`]
        .filter((said) => said !== "")
        .join("\n\n");
    case "failed": {
      const { said, wait } = failureWordsAt(words, error ?? null, now);

      return escaped(
        inTurn(words, words.failuresRun({ name }), error === undefined ? null : said, wait),
      );
    }
  }
};
