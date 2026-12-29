import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";

type Process = { readonly pid: number; readonly parent: number; readonly bytes: number };

const kilobytes = (text: string | undefined) => Number(text ?? 0) * 1024;

const onLinux = async (): Promise<ReadonlyArray<Process>> => {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  const statuses = await Promise.all(
    pids.map(async (pid) => ({
      pid: Number(pid),
      status: await readFile(`/proc/${pid}/status`, "utf8").catch(() => ""),
    })),
  );

  return statuses.map(({ pid, status }) => ({
    pid,
    parent: Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0),
    bytes: kilobytes(/^RssAnon:\s+(\d+)/m.exec(status)?.[1]),
  }));
};

const elsewhere = async (): Promise<ReadonlyArray<Process>> => {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,rss="]);

  return stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [pid, parent, rss] = line.trim().split(/\s+/);

      return { pid: Number(pid), parent: Number(parent), bytes: kilobytes(rss) };
    });
};

const running = () => (process.platform === "linux" ? onLinux() : elsewhere());

export const children = async (of: number) =>
  (await running()).filter(({ parent }) => parent === of).map(({ pid }) => pid);

export const familyMemory = async (of: ReadonlyArray<number>) => {
  const processes = await running();
  const family = (pid: number): number =>
    processes
      .filter((each) => each.parent === pid)
      .reduce(
        (sum, each) => sum + family(each.pid),
        processes.find((each) => each.pid === pid)?.bytes ?? 0,
      );

  return of.reduce((sum, pid) => sum + family(pid), 0);
};
