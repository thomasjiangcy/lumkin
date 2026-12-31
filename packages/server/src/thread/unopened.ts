import { type Attached, filesIn, shownAs } from "./attachments.ts";
import type { Event } from "./events.ts";

export const unopenedIn = (events: ReadonlyArray<Event>) =>
  events.flatMap((event) => (event.type === "model-responded" ? (event.data.unopened ?? []) : []));

const shownWhole = (events: ReadonlyArray<Event>, unopened: ReadonlyArray<string>) =>
  [...filesIn(events, ["input", "tool-finished"]).values()]
    .filter(
      (file: Attached) =>
        ["whole", "shrunk"].includes(shownAs(file)) && !unopened.includes(file.hash),
    )
    .map(({ hash }) => hash);

export const withoutFiles = (events: ReadonlyArray<Event>) => {
  const unopened = unopenedIn(events);
  const answered = events.findLastIndex(
    (event) => event.type === "model-responded" && event.data.stopReason !== "error",
  );
  const latest = shownWhole(events.slice(answered + 1), unopened);
  const all = shownWhole(events, unopened);

  return [latest, ...(latest.length === all.length ? [] : [all])].filter(
    ({ length }) => length > 0,
  );
};
