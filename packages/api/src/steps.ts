import { type ThreadEvent as ThreadEventSchema, turnFinished } from "./events.ts";

type ThreadEvent = typeof ThreadEventSchema.Type;
type Part = Extract<ThreadEvent, { type: "model-responded" }>["data"]["content"][number];

export const isStepPart = (part: Part) =>
  part.type === "toolCall"
    ? part.name !== "thread__reply"
    : part.type === "thinking" && part.thinking.trim() !== "";

export const withoutFinishedSteps = (
  events: ReadonlyArray<ThreadEvent>,
): ReadonlyArray<ThreadEvent> => {
  const end = events.findLastIndex(({ type }) => type === turnFinished) + 1;
  const kept: Array<ThreadEvent> = [];
  let endsTurn = false;

  for (const event of events.slice(0, end).toReversed()) {
    switch (event.type) {
      case "answered":
        if (event.data.connected !== undefined) {
          kept.push(event);
        }
        break;
      case "tool-finished":
        if (event.data.sent !== undefined || event.data.held !== undefined) {
          kept.push(event);
        }
        break;
      case "input":
      case "sent":
      case "run-failed":
        kept.push(event);
        break;
      case turnFinished:
        endsTurn = true;
        kept.push(event);
        break;
      case "model-responded": {
        const said =
          event.data.stopReason === "error"
            ? []
            : event.data.content.filter((part) => part.type !== "thinking" && !isStepPart(part));

        if (endsTurn || said.some((part) => part.type === "text" && part.text.trim() !== "")) {
          kept.push({ ...event, data: { ...event.data, content: said } });
        }
        endsTurn = false;
        break;
      }
    }
  }

  return [...kept.toReversed(), ...events.slice(end)];
};
