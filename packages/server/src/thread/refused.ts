import { turnFinished } from "@lumkin/api/events.ts";
import type { Event } from "./events.ts";

export const refusedReason = "ContentPolicyError";

const leftOut = new Set<Event["type"]>([
  "input",
  "nook-result",
  "script-failed",
  "browser-returned",
  "reacted",
  "notes-found",
  "model-responded",
  "tool-started",
  "tool-finished",
]);

const turnsIn = (events: ReadonlyArray<Event>) => {
  const turns: Array<Array<Event>> = [];
  let turn: Array<Event> = [];

  for (const event of events) {
    turn.push(event);
    if (event.type === turnFinished) {
      turns.push(turn);
      turn = [];
    }
  }

  return [...turns, turn];
};

const wasRefused = (turn: ReadonlyArray<Event>) => {
  const end = turn.at(-1);
  const last = turn.findLast((event) => event.type === "model-responded");

  return (
    end?.type === "turn-finished" &&
    end.data.reason === "failed" &&
    last?.type === "model-responded" &&
    last.data.error?.reason === refusedReason
  );
};

export const withoutRefused = (events: ReadonlyArray<Event>) =>
  turnsIn(events).flatMap((turn) =>
    wasRefused(turn) ? turn.filter(({ type }) => !leftOut.has(type)) : turn,
  );

export const usedBeforeRefusal = (events: ReadonlyArray<Event>) =>
  new Map(
    turnsIn(events)
      .filter(wasRefused)
      .map((turn) => [
        turn.at(-1)?.id,
        [
          ...new Set(
            turn.flatMap((event) => (event.type === "tool-started" ? [event.data.name] : [])),
          ),
        ],
      ]),
  );
