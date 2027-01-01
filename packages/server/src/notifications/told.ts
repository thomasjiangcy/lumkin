import { Clock, Duration, Effect } from "effect";

import type { UnreadNotice } from "@lumkin/api/notifications.ts";
import { type Unread, unreadSince } from "./unread.ts";

export const settles = Duration.toMillis("5 seconds");
export const worthTelling = Duration.toMillis("1 hour");

const longestText = 500;
const longestName = 100;

const shortened = (text: string, longest: number) =>
  text.length > longest ? `${text.slice(0, longest - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text;

export const toldOf = ({
  id,
  threadId,
  main,
  kind,
  name,
  note,
  text,
  about,
  topic,
}: Unread): typeof UnreadNotice.Type => ({
  kind,
  thread: main ? "main" : threadId,
  event: id,
  ...(name === null ? {} : { name: shortened(name, longestName) }),
  ...(note ? { note } : {}),
  ...(topic === "" ? {} : { topic: shortened(topic, longestName) }),
  ...(text === "" ? {} : { text: shortened(text, longestText) }),
  ...(about === null
    ? {}
    : {
        about: {
          ...about,
          title: shortened(about.title, longestName),
          place: shortened(about.place, longestName),
        },
      }),
});

export const stillUnread = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const unread = yield* unreadSince(now - worthTelling, "told or not");

  return unread.filter(({ createdAt }) => createdAt + settles <= now).map(toldOf);
}).pipe(Effect.withSpan("notifications.stillUnread"));
