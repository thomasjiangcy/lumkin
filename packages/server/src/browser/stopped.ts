import type { Stopped } from "#programs.ts";

export const whyStopped = ({ signal }: Stopped) =>
  signal === "SIGKILL"
    ? "The browser used too much memory, so it was closed with every page in it."
    : "The browser couldn't start, or it stopped.";
