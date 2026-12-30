import { turnFinished } from "@lumkin/api/events.ts";
import type { Event } from "./events.ts";

const isAsked = (event: Event) => event.type === "input" && event.data.automationId === undefined;

const isShown = (event: Event) => {
  switch (event.type) {
    case "sent":
      return true;
    case "model-responded":
      return (
        event.data.stopReason !== "error" &&
        event.data.content.some((part) => part.type === "text" && part.text.trim() !== "")
      );
    case "tool-finished": {
      const { sent, held, asked, thread, reacted, poll } = event.data;

      return (
        asked === true || [sent, held, thread, reacted, poll].some((shown) => shown !== undefined)
      );
    }
    default:
      return false;
  }
};

export const awaitsReply = (events: ReadonlyArray<Event>) => {
  const turn = events.slice(events.findLastIndex(({ type }) => type === turnFinished) + 1);

  return turn.some(isAsked) && !turn.some(isShown);
};
