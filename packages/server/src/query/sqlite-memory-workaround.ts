import { once } from "node:events";
import { Worker } from "node:worker_threads";

type Limits = {
  readonly bytes: number;
  readonly milliseconds: number;
  readonly tooMuchMemory: string;
  readonly tooSlow: string;
};

const watch = () => {
  const { writeSync } = process.getBuiltinModule("node:fs");
  const { setInterval } = process.getBuiltinModule("node:timers");
  const { workerData: limits }: { workerData: Limits } =
    process.getBuiltinModule("node:worker_threads");
  const started = performance.now();

  setInterval(() => {
    const said =
      process.memoryUsage.rss() > limits.bytes
        ? limits.tooMuchMemory
        : performance.now() - started > limits.milliseconds
          ? limits.tooSlow
          : undefined;

    if (said !== undefined) {
      writeSync(1, `${said}\n`);
      process.kill(process.pid, "SIGKILL");
    }
  }, 20);
};

export const watched = async <A>(limits: Limits, work: () => A) => {
  const watcher = new Worker(`(${watch.toString()})()`, { eval: true, workerData: limits });

  await once(watcher, "online");
  const done = work();
  await watcher.terminate();

  return done;
};

const watchProcess = () => {
  const { setInterval } = process.getBuiltinModule("node:timers");
  const { workerData: most }: { workerData: number } =
    process.getBuiltinModule("node:worker_threads");
  const parent = process.ppid;

  setInterval(() => {
    if (process.memoryUsage.rss() > most || process.ppid !== parent) {
      process.kill(process.pid, "SIGKILL");
    }
  }, 20);
};

export const killWhenOverOrAlone = async (bytes: number) => {
  const watcher = new Worker(`(${watchProcess.toString()})()`, { eval: true, workerData: bytes });

  await once(watcher, "online");
};
