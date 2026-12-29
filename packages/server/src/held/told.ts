import type { Held } from "@lumkin/api/held.ts";

type Told = Pick<typeof Held.Type, "id" | "action" | "state" | "answer" | "problem">;

const sentPlaces = { email: "in their sent email", invitation: "on their calendar" } as const;

type Share = Extract<Told["action"], { readonly kind: "share" }>;

const alwaysAllowed = (id: string, { group, from }: Share, answer: string) => {
  const what = from.map((source) => `${source.kind} ${source.id}`).join(", ");
  const name = group.name ?? "the group";

  return answer === "calendar"
    ? `The owner pressed Always allow on card ${id}, for the whole calendar ${what} is on. ${name} can see all of that calendar from now on, until it's taken back with calendar__share.`
    : `The owner pressed Always allow on card ${id}. ${name} can use ${what} itself from now on, later changes included, until it's taken back with thread__stop_sharing.`;
};

const aboutSharing = ({
  id,
  action,
  state,
  answer,
  problem,
}: Told & { readonly action: Share }) => {
  switch (state) {
    case "done":
      if (answer !== null) {
        return alwaysAllowed(id, action, answer);
      }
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

export const settledResult = ({ id, action, state, answer, problem }: Told) => {
  if (action.kind === "share") {
    return aboutSharing({ id, action, state, answer, problem });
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
