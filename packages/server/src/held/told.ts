import type { Held } from "@lumkin/api/held.ts";

type Told = Pick<typeof Held.Type, "id" | "action" | "state" | "problem">;

const sentPlaces = { email: "in their sent email", invitation: "on their calendar" } as const;

const aboutSharing = ({ id, state, problem }: Pick<Told, "id" | "state" | "problem">) => {
  switch (state) {
    case "done":
      return `The owner allowed card ${id}. You're telling the group now, if it still helps there.`;
    case "failed":
      return `The owner allowed card ${id}, but nothing was shared. What went wrong: "${problem}". They can still press Try again. Tell them what went wrong, and fix it if you can.`;
    case "unsure":
      return `The owner allowed card ${id}, but it isn't certain whether the group was told. What went wrong: "${problem}". Tell them so.`;
    case "outdated":
      return `Card ${id} was closed because it's out of date. Nothing was shared.`;
    default:
      return `The owner didn't allow card ${id}, so nothing was shared. Don't bring it up again unless they do.`;
  }
};

export const isQuiet = ({ state }: Pick<Told, "state">) =>
  state === "done" || state === "dropped" || state === "outdated";

export const settledResult = ({ id, action, state, problem }: Told) => {
  if (action.kind === "share") {
    return aboutSharing({ id, state, problem });
  }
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
