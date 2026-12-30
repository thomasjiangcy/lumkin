import { Clock, Effect, Option } from "effect";

import type { StoredFile } from "@lumkin/api/content.ts";
import type { Why } from "@lumkin/words/failures.ts";
import { publicUrl } from "#login/public-url.ts";
import { ownersZone } from "#settings.ts";
import { ownersLanguage, ownersWords } from "#words.ts";
import type { Manner } from "./channel.ts";
import { eventWords, headed } from "./markdown.ts";
import { nooksLinkedIn, nookWords } from "./nooks.ts";
import { linkedState, unsentReplies } from "./threads.ts";

type Unsent = Effect.Success<ReturnType<typeof unsentReplies>>[number];

export type Next<Part> = {
  readonly externalThreadId: string;
  readonly externalId: string;
  readonly eventId: string;
  readonly index: number;
} & (
  | {
      readonly kind: "failed";
      readonly name: string | null;
      readonly why: Why | null;
      readonly lentBy: string | null;
    }
  | { readonly kind: "reply"; readonly part: Part }
  | { readonly kind: "file"; readonly file: typeof StoredFile.Type; readonly original: boolean }
);

const markdownOf = Effect.fnUntraced(function* ({
  about,
  nook,
  text,
}: Extract<Unsent, { kind: "reply" }>) {
  const now = yield* Clock.currentTimeMillis;
  const said =
    about === null
      ? text
      : [text, eventWords(yield* ownersLanguage, about, yield* ownersZone, now)]
          .filter((each) => each !== "")
          .join("\n\n");

  return nook !== null
    ? nookWords(yield* ownersWords, nook, said, (yield* publicUrl).origin, now)
    : about === null
      ? said
      : headed(about.title, said);
});

export const nextPart = Effect.fn("external.nextPart")(function* <Part>(
  channel: {
    readonly provider: string;
    readonly parts: (markdown: string, manner: Manner) => ReadonlyArray<Part>;
  },
  threadId: string,
  since = 0,
) {
  const linked = yield* linkedState(channel.provider, threadId);

  if (Option.isNone(linked)) {
    return Option.none<Next<Part>>();
  }
  const { id: externalThreadId, externalId, audience } = linked.value;

  for (const unsent of yield* unsentReplies(externalThreadId, since)) {
    const at = { externalThreadId, externalId, eventId: unsent.eventId, index: unsent.sent };

    switch (unsent.kind) {
      case "failed": {
        if (unsent.sent === 0) {
          return Option.some<Next<Part>>({
            ...at,
            kind: "failed",
            name: unsent.name,
            why: unsent.why,
            lentBy: unsent.lentBy,
          });
        }
        break;
      }
      case "files": {
        const file = unsent.files?.sent?.[unsent.sent];

        if (file !== undefined) {
          const original = unsent.files?.originals === true;

          return Option.some<Next<Part>>({ ...at, kind: "file", file, original });
        }
        break;
      }
      case "reply": {
        const markdown = yield* markdownOf(unsent);
        const manner = {
          previews: unsent.previews,
          silent: unsent.preamble,
          nooks: yield* nooksLinkedIn(
            markdown,
            audience === "private" ? undefined : { provider: channel.provider, externalId },
          ),
        };
        const part = channel.parts(markdown, manner)[unsent.sent];

        if (part !== undefined) {
          return Option.some<Next<Part>>({ ...at, kind: "reply", part });
        }
      }
    }
  }
  return Option.none<Next<Part>>();
});
