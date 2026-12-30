import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";

export type Process = {
  readonly pid: number;
  readonly parent: number;
  readonly name: string;
  readonly own: number;
  readonly shared: number;
};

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
    name: /^Name:\t(.+)$/m.exec(status)?.[1] ?? "",
    own: kilobytes(/^RssAnon:\s+(\d+)/m.exec(status)?.[1]),
    shared: kilobytes(/^RssShmem:\s+(\d+)/m.exec(status)?.[1]),
  }));
};

const elsewhere = async (): Promise<ReadonlyArray<Process>> => {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,rss=,ucomm="]);

  return stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [pid, parent, rss, ...name] = line.trim().split(/\s+/);

      return {
        pid: Number(pid),
        parent: Number(parent),
        name: name.join(" "),
        own: kilobytes(rss),
        shared: 0,
      };
    });
};

export const processes = () => (process.platform === "linux" ? onLinux() : elsewhere());
