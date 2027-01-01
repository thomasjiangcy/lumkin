import { Effect } from "effect";

import { publicUrl } from "#login/public-url.ts";
import { Member } from "#member/member.ts";
import { nooksInGroup, nooksOpenTo } from "#nooks/nooks.ts";
import { ownersWords } from "#words.ts";
import type { LinkedNook } from "./channel.ts";
import type { GroupChat } from "./group-members.ts";

export const nooksLinkedIn = Effect.fn("external.nooksLinkedIn")(function* (
  markdown: string,
  group?: GroupChat,
) {
  const { origin } = yield* publicUrl;
  const urlOf = (id: string) => `${origin}/nooks/${id}`;

  if (!origin.startsWith("https://") || !markdown.includes(urlOf(""))) {
    return [];
  }
  const { id: memberId } = yield* Member;
  const words = yield* ownersWords;

  return (yield* group === undefined ? nooksOpenTo(memberId) : nooksInGroup(group))
    .filter(({ id }) => markdown.includes(urlOf(id)))
    .map(({ id, name }): LinkedNook & { readonly id: string } => ({
      id,
      name,
      opens: words.nooksOpen({ name }),
      url: urlOf(id),
    }));
});
