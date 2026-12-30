import { processes } from "#processes.ts";

export const children = async (of: number) =>
  (await processes()).filter(({ parent }) => parent === of).map(({ pid }) => pid);

export const familyMemory = async (of: ReadonlyArray<number>) => {
  const running = await processes();
  const family = (pid: number): number =>
    running
      .filter((each) => each.parent === pid)
      .reduce(
        (sum, each) => sum + family(each.pid),
        running.find((each) => each.pid === pid)?.own ?? 0,
      );

  return of.reduce((sum, pid) => sum + family(pid), 0);
};
