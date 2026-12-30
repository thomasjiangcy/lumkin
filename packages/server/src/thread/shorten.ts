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

export const shorten = Effect.fn("thread.shorten")(function* (events: ReadonlyArray<Event>) {
  const end = events.findLastIndex(({ type }) => type === "turn-finished");
  const last = events[end];
  const before = events.findLast((event) => event.type === "compacted")?.data;

  if (last === undefined || last.seq <= (before?.upTo ?? 0)) {
    return undefined;
  }
  const earlier = withoutRefused(events.slice(0, end + 1)).filter(
    ({ seq }) => seq > (before?.upTo ?? 0),
  );
  const said = toSaid(linesIn(earlier, (yield* ownerName()) ?? "The owner"));
  const data: Compacted["data"] = {
    upTo: last.seq,
    ...(before?.summary === undefined ? {} : { summary: before.summary }),
    recent: latestLines([...(before?.recent ?? []), ...said]),
  };
  const started = [toldSince(events).at(-1), pinnedAtStart(events)];

  return {
    data,
    events: [
      ...events,
      { ...last, type: "compacted", data },
      ...started.flatMap((event) => event ?? []),
    ],
  } satisfies Short;
});
