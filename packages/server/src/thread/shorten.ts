import { Effect } from "effect";

import { ownerName } from "#people.ts";
import { latestLines, linesIn, toSaid } from "./chat.ts";
import type { Event } from "./events.ts";
import { pinnedAtStart, toldSince } from "./prompt.ts";
import { withoutRefused } from "./refused.ts";

type Compacted = Extract<Event, { type: "compacted" }>;

export interface Short {
  readonly data: Compacted["data"];
  readonly events: ReadonlyArray<Event>;
}

const isEmpty = ({ summary, recent = [] }: Compacted["data"]) =>
  summary === undefined && recent.length === 0;

export const shorter = Effect.fn("thread.shorter")(function* (events: ReadonlyArray<Event>) {
  const latest = events.at(-1);
  const end = events.findLastIndex(({ type }) => type === "turn-finished");
  const before = events.findLast((event) => event.type === "compacted")?.data;
  const upTo = Math.max(events[end]?.seq ?? 0, before?.upTo ?? 0);
  const isSame = upTo === before?.upTo;

  if (latest === undefined || upTo === 0 || (isSame && isEmpty(before))) {
    return [];
  }
  const earlier = withoutRefused(events.slice(0, end + 1)).filter(
    ({ seq }) => seq > (before?.upTo ?? 0),
  );
  const said = toSaid(linesIn(earlier, (yield* ownerName()) ?? "The owner"));
  const inWords: Compacted["data"] = {
    upTo,
    ...(before?.summary === undefined ? {} : { summary: before.summary }),
    recent: latestLines([...(before?.recent ?? []), ...said]),
  };
  const alone: Compacted["data"] = { upTo, recent: [] };
  const started = [toldSince(events).at(-1), pinnedAtStart(events)].flatMap((event) => event ?? []);

  return [...(isSame || isEmpty(inWords) ? [] : [inWords]), alone].map((data): Short => ({
    data,
    events: [...events, { ...latest, type: "compacted", data }, ...started],
  }));
});
