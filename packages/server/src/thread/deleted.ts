import type { Event } from "./events.ts";

const deletedMessage = { type: "text" as const, text: "[They deleted this message.]" };

export const withoutDeleted = (events: Array<Event>): Array<Event> => {
  const deleted = new Set(
    events.flatMap((event) => (event.type === "deleted" ? [event.data.queueId] : [])),
  );
  const isDeleted = (queueId: string | undefined) => queueId !== undefined && deleted.has(queueId);

  return deleted.size === 0
    ? events
    : events.map((event) => {
        if (event.type !== "input") {
          return event;
        }
        const { queueId, corrects, repliedTo, content } = event.data;
        const { text: _, quote: __, ...which } = repliedTo ?? {};

        return {
          ...event,
          data: {
            ...event.data,
            content: isDeleted(queueId) || isDeleted(corrects) ? [deletedMessage] : content,
            ...(isDeleted(repliedTo?.queueId) ? { repliedTo: which } : {}),
          },
        };
      });
};
