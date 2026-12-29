import type { Held as HeldSchema } from "@lumkin/api/held.ts";

export type Held = typeof HeldSchema.Type;

export const latestHeld = (...reads: ReadonlyArray<ReadonlyArray<Held>>): ReadonlyArray<Held> => {
  const latest = new Map<string, Held>();

  for (const held of reads.flat()) {
    const known = latest.get(held.id);

    if (known === undefined || held.changedAt >= known.changedAt) {
      latest.set(held.id, held);
    }
  }
  return [...latest.values()];
};

const over: ReadonlySet<Held["state"]> = new Set([
  "done",
  "dropped",
  "unsure",
  "replaced",
  "outdated",
]);

export const isOver = ({ state }: Held) => over.has(state);
