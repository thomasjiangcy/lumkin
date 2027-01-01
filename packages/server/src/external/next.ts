import { Clock, Effect, Option } from "effect";

import type { StoredFile } from "@lumkin/api/content.ts";
import type { DrawnAs, Poll } from "@lumkin/api/events.ts";
import type { Why } from "@lumkin/words/failures.ts";
import { ownersZone } from "#settings.ts";
import { ownersLanguage } from "#words.ts";
import type { Channel, Manner } from "./channel.ts";
import { eventWords, headed } from "./markdown.ts";
import { nooksLinkedIn } from "./nooks.ts";
import { tagsFor } from "./tags.ts";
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
  | {
      readonly kind: "reply";
      readonly part: Part;
      readonly nooks: ReadonlyArray<{ readonly id: string }>;
    }
  | { readonly kind: "poll"; readonly poll: typeof Poll.Type }
  | { readonly kind: "reaction"; readonly to: string; readonly reaction: string }
  | {
      readonly kind: "card";
      readonly drawnAs: typeof DrawnAs.Type;
      readonly text: string;
      readonly part: Part;
    }
  | { readonly kind: "file"; readonly file: typeof StoredFile.Type; readonly original: boolean }
);

const markdownOf = Effect.fnUntraced(function* ({
  about,
  text,
}: Extract<Unsent, { kind: "reply" }>) {
  if (about === null) {
    return text;
  }
  const now = yield* Clock.currentTimeMillis;
  const when = eventWords(yield* ownersLanguage, about, yield* ownersZone, now);

  return headed(about.title, [text, when].filter((each) => each !== "").join("\n\n"));
});

export const nextPart = Effect.fn("external.nextPart")(function* <Part>(
  channel: {
    readonly provider: string;
    readonly read: Channel["read"];
    readonly sendsSilently: boolean;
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
      case "reaction": {
        if (unsent.sent === 0 && unsent.reacted !== undefined) {
          return Option.some<Next<Part>>({ ...at, kind: "reaction", ...unsent.reacted });
        }
        break;
      }
      case "poll": {
        if (unsent.sent === 0 && unsent.poll !== undefined) {
          return Option.some<Next<Part>>({ ...at, kind: "poll", poll: unsent.poll });
        }
        break;
      }
      case "reply": {
        if (unsent.preamble && !channel.sendsSilently) {
          break;
        }
        const markdown = yield* markdownOf(unsent);
        const nooks = yield* nooksLinkedIn(
          markdown,
          audience === "private" ? undefined : { provider: channel.provider, externalId },
        );
        const manner = {
          previews: unsent.previews,
          silent: unsent.preamble,
          nooks,
          tags: audience === "private" ? [] : yield* tagsFor(channel, externalThreadId, markdown),
        };
        const part = channel.parts(markdown, manner)[unsent.sent];

        if (part !== undefined && unsent.drawnAs !== null) {
          const { drawnAs, text } = unsent;

          if (unsent.sent === 0) {
            return Option.some<Next<Part>>({ ...at, kind: "card", drawnAs, text, part });
          }
        } else if (part !== undefined) {
          return Option.some<Next<Part>>({ ...at, kind: "reply", part, nooks });
        }
      }
    }
  }
  return Option.none<Next<Part>>();
});
