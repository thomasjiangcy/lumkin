import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { Duration, Effect, Schedule } from "effect";

import { diskLeft, DiskSpare } from "#disk.ts";
import { type Command, Stopped } from "#programs.ts";
import { systemctl } from "#systemd.ts";

export type Limits = {
  readonly slice: string;
  readonly together: string;
  readonly each: string;
};

export const usual: Limits = { slice: "lumkin-sandboxes.slice", together: "50%", each: "25%" };

const mostTasks = 2000;
const nearlyFull = 0.9;
const betweenLooks = Duration.millis(250);
const toTidyUpWith = 100 * 1000 ** 2;

const stoppedBecause = (why: string) =>
  new Stopped({ message: `${why}, so everything running here was stopped.` });
const usedTooMuchMemory = stoppedBecause("It used too much memory");
const serverIsLow = stoppedBecause("The server ran low on memory for commands");
const filledTheDisk = stoppedBecause("The disk is almost full");

const canLimit = ({ slice, together }: Limits) =>
  systemctl("set-property", "--runtime", slice, `MemoryMax=${together}`, "MemorySwapMax=0").pipe(
    Effect.as(true),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning(
          "Sandboxes run without a limit on memory here: there's no systemd.",
          cause,
        ),
        false,
      ),
    ),
  );

const numberIn = (stat: string, name: string) =>
  Number(new RegExp(`^${name} (\\d+)$`, "m").exec(stat)?.[1] ?? 0);

const heldBy = async (group: string) => {
  const stat = await readFile(join(group, "memory.stat"), "utf8").catch(() => "");

  return numberIn(stat, "anon") + numberIn(stat, "shmem");
};

export const sandboxesHold = Effect.fn("sealed.sandboxesHold")(
  function* (slice: string) {
    const group = yield* systemctl("show", slice, "--property=ControlGroup", "--value");

    if (group === "") {
      return { bytes: 0, pids: [] };
    }
    const all = join("/sys/fs/cgroup", group);

    return yield* Effect.promise(async () => {
      const files = await readdir(all, { recursive: true });
      const lists = files.filter((file) => basename(file) === "cgroup.procs");
      const pids = await Promise.all(
        lists.map((file) => readFile(join(all, file), "utf8").catch(() => "")),
      );

      return {
        bytes: await heldBy(all),
        pids: pids.join("\n").split("\n").filter(Boolean).map(Number),
      };
    });
  },
  Effect.catchCause((cause) =>
    Effect.as(Effect.logDebug("Couldn't see what sandboxes hold", cause), { bytes: 0, pids: [] }),
  ),
);

const timesFull = (slice: string) =>
  systemctl("show", slice, "--property=ControlGroup", "--value").pipe(
    Effect.flatMap((group) =>
      Effect.promise(() =>
        readFile(join("/sys/fs/cgroup", group, "memory.events.local"), "utf8").catch(() => ""),
      ),
    ),
    Effect.map((events) => numberIn(events, "oom")),
    Effect.orElseSucceed(() => 0),
  );

const isNearlyFull = async (group: string) => {
  const most = Number(await readFile(join(group, "memory.max"), "utf8").catch(() => "max"));

  return (await heldBy(group)) > most * nearlyFull;
};

const holdsMost = async (group: string) => {
  const all = dirname(group);
  const beside = (await readdir(all)).filter((name) => name.endsWith(".scope"));
  const held = await Promise.all(beside.map((name) => heldBy(join(all, name))));

  return (await heldBy(group)) >= Math.max(...held);
};

const memoryTrouble = async (group: string) => {
  if (await isNearlyFull(group)) {
    return usedTooMuchMemory;
  }

  return (await isNearlyFull(dirname(group))) && (await holdsMost(group)) ? serverIsLow : undefined;
};

const memoryFills = Effect.fnUntraced(
  function* (unit: string) {
    const group = yield* systemctl("show", unit, "--property=ControlGroup", "--value").pipe(
      Effect.repeat({
        until: (group) => group !== "",
        schedule: Schedule.spaced(betweenLooks),
      }),
    );
    const trouble = yield* Effect.promise(() => memoryTrouble(join("/sys/fs/cgroup", group))).pipe(
      Effect.repeat({
        until: (trouble) => trouble !== undefined,
        schedule: Schedule.spaced(betweenLooks),
      }),
    );

    return yield* trouble ?? usedTooMuchMemory;
  },
  Effect.catchTag("ServiceFailed", () => Effect.never),
);

export const limiting = (limits: Limits) =>
  Effect.map(Effect.cached(canLimit(limits)), (canLimit) =>
    Effect.fnUntraced(function* (command: Command) {
      if (!(yield* canLimit)) {
        return { command, fills: Effect.never, why: Effect.succeed<Stopped> };
      }
      const unit = `lumkin-sandbox-${randomUUID()}.scope`;
      const limited: Command = [
        "systemd-run",
        "--user",
        "--scope",
        "--quiet",
        `--slice=${limits.slice}`,
        `--unit=${unit}`,
        `--property=TasksMax=${mostTasks}`,
        `--property=MemoryMax=${limits.each}`,
        "--",
        ...command,
      ];

      const before = yield* timesFull(limits.slice);
      const outOfMemory = Effect.map(timesFull(limits.slice), (now) =>
        now > before ? serverIsLow : usedTooMuchMemory,
      );

      yield* Effect.addFinalizer(() => Effect.ignore(systemctl("reset-failed", unit)));

      return {
        command: limited,
        fills: memoryFills(unit),
        why: (stopped: Stopped) =>
          systemctl("show", unit, "--property=Result", "--value").pipe(
            Effect.flatMap((result) =>
              result === "oom-kill" ? outOfMemory : Effect.succeed(stopped),
            ),
            Effect.orElseSucceed(() => stopped),
          ),
      };
    }),
  );

export const diskFills = Effect.fnUntraced(function* (directory: string) {
  const spare = yield* DiskSpare;
  const { free } = yield* diskLeft(directory);
  const least = Math.min(spare, free - toTidyUpWith);

  yield* diskLeft(directory).pipe(
    Effect.repeat({
      until: (left) => left.free < least,
      schedule: Schedule.spaced(betweenLooks),
    }),
  );

  return yield* filledTheDisk;
});
