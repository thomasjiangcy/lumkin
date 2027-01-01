import type { Event } from "./events.ts";

const isAbout = (event: Event, calls: ReadonlySet<string>) =>
  event.type === "tool-finished" && calls.has(event.data.toolCallId);

export const asSeen = (events: ReadonlyArray<Event>): Array<Event> => {
  const seen: Array<Event> = [];

  for (const event of events) {
    const running = event.type === "model-responded" ? event.data.stillRunning : undefined;

    if (running === undefined) {
      seen.push(event);
      continue;
    }
    const calls = new Set(running);
    const from = seen.findLastIndex(({ type }) => type === "model-responded") + 1;
    const since = seen.splice(from);

    seen.push(
      ...since.filter((earlier) => !isAbout(earlier, calls)),
      event,
      ...since.filter((earlier) => isAbout(earlier, calls)),
    );
  }

  return seen;
};
