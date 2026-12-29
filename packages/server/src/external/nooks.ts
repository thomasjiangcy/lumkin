import { Effect } from "effect";

import type { AboutNook } from "@lumkin/api/events.ts";
import type { Words } from "@lumkin/words/en.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { publicUrl } from "#login/public-url.ts";
import { Member } from "#member/member.ts";
import { nooksInGroup, nooksOpenTo } from "#nooks/nooks.ts";
import { ownersWords } from "#words.ts";
import type { LinkedNook } from "./channel.ts";
import { failureWordsAt } from "./failures.ts";
import type { GroupChat } from "./group-members.ts";
import { escaped, headed } from "./markdown.ts";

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

export const nooksLinkedIn = Effect.fn("external.nooksLinkedIn")(function* (
  markdown: string,
  group?: GroupChat,
) {
  const { origin } = yield* publicUrl;
  const urlOf = (id: string) => `${origin}/nooks/${id}`;

  if (!markdown.includes(urlOf(""))) {
    return [];
  }
  const { id: memberId } = yield* Member;
  const words = yield* ownersWords;

  return (yield* group === undefined ? nooksOpenTo(memberId) : nooksInGroup(group))
    .filter(({ id }) => markdown.includes(urlOf(id)))
    .map(({ id, name }): LinkedNook => ({
      name,
      opens: words.nooksOpen({ name }),
      url: urlOf(id),
    }));
});
