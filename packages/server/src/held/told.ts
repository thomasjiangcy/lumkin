import type { Held } from "@lumkin/api/held.ts";

type Told = Pick<typeof Held.Type, "id" | "action" | "state" | "problem">;

const sentPlaces = { email: "in their sent email", invitation: "on their calendar" } as const;

export const isQuiet = ({ state }: Pick<Told, "state">) => state === "done" || state === "dropped";

export const settledResult = ({ id, action, state, problem }: Told) => {
  switch (state) {
    case "done":
      return `Card ${id} was sent.`;
    case "failed":
      return `Card ${id} wasn't sent. What went wrong: "${problem}". The owner can still press Send again. Tell them what went wrong, and fix it if you can.`;
    case "unsure":
      return `It isn't certain whether card ${id} was sent. What went wrong: "${problem}". Look ${sentPlaces[action.kind]} before anything else, then tell the owner whether it went. Show it again only if it didn't.`;
    default:
      return `Card ${id} was discarded, so it wasn't sent. Leave it at that unless the owner asks.`;
  }
};
