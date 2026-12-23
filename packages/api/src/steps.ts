import { type ThreadEvent as ThreadEventSchema, turnFinished } from "./events.ts";

type ThreadEvent = typeof ThreadEventSchema.Type;
type Part = Extract<ThreadEvent, { type: "model-responded" }>["data"]["content"][number];

export const isStepPart = (part: Part) =>
  part.type === "toolCall"
    ? part.name !== "reply_in_thread"
    : part.type === "thinking" && part.thinking.trim() !== "";

export const withoutFinishedSteps = (
  events: ReadonlyArray<ThreadEvent>,
): ReadonlyArray<ThreadEvent> => {
  const end = events.findLastIndex(({ type }) => type === turnFinished) + 1;
  const kept: Array<ThreadEvent> = [];
  let stepFollows = false;
  let endsTurn = false;

  for (const event of events.slice(0, end).toReversed()) {
    switch (event.type) {
      case "input":
        stepFollows = false;
        kept.push(event);
        break;
      case "answered":
        if (event.data.connected !== undefined) {
          kept.push(event);
        }
        break;
      case "tool-finished":
        if (event.data.sent !== undefined) {
          kept.push(event);
        }
        break;
      case "sent":
      case "run-failed":
        kept.push(event);
        break;
      case turnFinished:
        endsTurn = true;
        kept.push(event);
        break;
      case "model-responded": {
        const said = event.data.stopReason === "error" ? [] : event.data.content;
        const lastStep = said.findLastIndex(isStepPart);
        const answer = stepFollows ? [] : said.slice(lastStep + 1);

        if (endsTurn || answer.length > 0) {
          kept.push({ ...event, data: { ...event.data, content: answer } });
        }
        stepFollows ||= lastStep !== -1;
        endsTurn = false;
        break;
      }
    }
  }

  return [...kept.toReversed(), ...events.slice(end)];
};
