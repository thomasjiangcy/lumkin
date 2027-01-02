import type { Drawing, Piece, PieceLine } from "@lumkin/api/work.ts";

export type Face = (typeof Piece.Type)["front"];

const drawn: Record<
  (typeof Drawing.Type)["shows"],
  Record<(typeof Drawing.Type)["look"], string>
> = {
  screen: { sketch: "Sketch", mockup: "Mockup, not built yet" },
  example: { sketch: "Rough example", mockup: "Example, not built yet" },
  evidence: { sketch: "Roughly what happens", mockup: "What happens, not run yet" },
  document: { sketch: "Rough draft", mockup: "Draft" },
};

export const labelOf = (
  face: Face,
  { look, shows }: Pick<typeof PieceLine.Type, "look" | "shows">,
) =>
  face === "running"
    ? "Working"
    : face === "drawing" && look !== null && shows !== null
      ? drawn[shows][look]
      : "Notes";

const standing = ({
  working,
  handedOver,
  pullRequest,
  open,
  ...line
}: Omit<typeof PieceLine.Type, "id" | "name" | "purpose">) =>
  working
    ? "Lumkin is on it"
    : pullRequest === "opened"
      ? words.pullRequestOpen
      : handedOver
        ? "Ready for you to judge"
        : (open ?? labelOf(line.front, line));

export const lineOf = (line: typeof PieceLine.Type) => ({
  name: line.name ?? line.purpose,
  standing: standing(line),
});

const steps: Record<string, string> = {
  work__note: "Writing it down",
  work__draw: "Drawing it",
  work__change: "Changing it",
  work__run: "Starting it",
  work__hand_over: "Getting it ready for you",
  work__back: "Going back",
  work__start: "Starting another piece",
  work__open: "Finding where that belongs",
  workspace__read: "Reading the files",
  workspace__write: "Writing the code",
  workspace__edit: "Writing the code",
  workspace__shell: "Running a command",
  web__search: "Searching the web",
  web__fetch: "Reading a page",
};

export const doingWords = (doing: (typeof Piece.Type)["doing"]) =>
  doing === null ? "Thinking" : (steps[doing.name] ?? "Working on it");

const many = (count: number, one: string) => (count === 0 ? [] : [`${count} ${one}`]);

export const countsOf = ({ decided, open }: Pick<typeof Piece.Type, "decided" | "open">) =>
  [...many(decided.length, "decided"), ...many(open.length, "open")].join(", ");

export const words = {
  title: "Build",
  allWork: "All work",
  everyday: "Everyday",
  ask: "What's on your mind?",
  askHere: "Say what to change, or press a part of it",
  askNotes: "Say more, or ask to see it",
  noModel: "Connect a model in everyday Lumkin first.",
  lost: "Can't reach Lumkin. Trying again.",
  gone: "This piece of work isn't here.",
  lookInside: "Look inside",
  close: "Close",
  history: "History",
  files: "Files",
  noFiles: "No files yet.",
  moreFiles: "Only the first 2,000 are shown.",
  noFile: "This file can't be shown.",
  bringBack: "Bring back",
  you: "You",
  send: "Send",
  stop: "Stop",
  dismiss: "Dismiss",
  failed: "That didn't work.",
  notSent: "That didn't reach Lumkin.",
  again: "Try again",
  decided: "Decided",
  open: "Still open",
  eye: "Needs your eye",
  checked: "Checked",
  unsure: "Couldn't check",
  notes: "Notes",
  now: "Now",
  printed: "What it printed",
  nothingPrinted: "It printed nothing.",
  starting: "Starting it",
  ownTab: "Open in its own tab",
  asItWas: "As it was",
  keep: "Keep this one",
  keeping: (name: string) => `Keep the ${name} look.`,
  about: (what: string) => `About: ${what}`,
  lastTime: (said: string) => `Last time: ${said}`,
  needsGitHub: "This needs GitHub.",
  connectGitHub: "Connect GitHub",
  gitHubAs: (account: string) => `GitHub: ${account}`,
  disconnect: "Disconnect",
  pullRequest: "Pull request",
  pullRequestOpen: "Pull request open",
  openPullRequest: "Open pull request",
  updatePullRequest: "Update pull request",
  openingPullRequest: "Opening it",
  numbered: (repository: string, number: number) => `${repository} #${number}`,
  started: (name: string) => `Started ${name}`,
} as const;
