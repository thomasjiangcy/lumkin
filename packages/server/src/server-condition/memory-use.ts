import type { Process } from "#processes.ts";

export const memoryByProgram = (
  running: ReadonlyArray<Process>,
  lumkin: number,
  sandboxes: { readonly bytes: number; readonly pids: ReadonlyArray<number> },
) => {
  const inSandboxes = new Set(sandboxes.pids);
  const named = new Map(
    running
      .filter(({ pid }) => !inSandboxes.has(pid))
      .map((each) => [
        each.pid,
        { ...each, name: each.pid === lumkin ? "Lumkin itself" : each.name },
      ]),
  );
  const firstOf = (each: Process): number => {
    const parent = named.get(each.parent);

    return parent?.name === each.name && parent.pid !== each.pid ? firstOf(parent) : each.pid;
  };
  const programs = new Map<number, { name: string; own: number; shared: number }>();

  for (const each of named.values()) {
    const first = firstOf(each);
    const { own, shared } = programs.get(first) ?? { own: 0, shared: 0 };

    programs.set(first, {
      name: each.name,
      own: own + each.own,
      shared: Math.max(shared, each.shared),
    });
  }
  const used = new Map([["Commands Lumkin is running", sandboxes.bytes]]);

  for (const { name, own, shared } of programs.values()) {
    used.set(name, (used.get(name) ?? 0) + own + shared);
  }

  return [...used]
    .map(([name, bytes]) => ({ name, bytes }))
    .toSorted((one, other) => other.bytes - one.bytes);
};
