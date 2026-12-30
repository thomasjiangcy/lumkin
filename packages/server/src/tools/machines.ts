import { DateTime, Effect, Option, Schema } from "effect";

import { allMachines, rename, resourcesOf, share, systemOf } from "#machines/machines.ts";
import type { Resources } from "#machines/resources.ts";
import type { Runs, WhyNot } from "#sandbox/setup.ts";
import { isReady } from "#snapshots/image.ts";
import type { KeptImage } from "#snapshots/images.ts";
import { isNewer } from "#releases/releases.ts";
import { readSettings } from "#settings.ts";
import { version } from "#version.ts";
import { AskOwner, makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const machines = Effect.orDie(allMachines());

const ownWithId = Effect.fnUntraced(function* (id: string) {
  const all = yield* machines;
  const own = all.filter(({ mine }) => mine);
  const machine = own.find((each) => each.id === id);
  const others = all.find((each) => each.id === id);

  if (machine === undefined && others !== undefined) {
    return yield* new ToolFailed({
      message: `${others.name} is shared with the owner. Only the person who added it can change it.`,
    });
  }

  if (machine === undefined) {
    const known = own.map((each) => `${each.id} (${each.name})`).join(", ");

    return yield* new ToolFailed({
      message: `There's no machine ${id}. The owner's machines: ${known || "none"}.`,
    });
  }

  return machine;
});

const id = Schema.String.annotate({ description: "The machine's id, from machines__list." });

const timeIn = (zone: string) => (time: number) => {
  const at = DateTime.makeUnsafe(time);

  return Option.match(DateTime.setZoneNamed(at, zone), {
    onNone: () => DateTime.formatIso(at),
    onSome: DateTime.formatIsoZoned,
  });
};

const cannot: Readonly<Record<WhyNot, string>> = {
  system: "can't run sandboxes, because there's none for its kind of computer",
  virtualization:
    "can't run sandboxes, because it has no /dev/kvm: virtualization is missing or turned off",
  permission:
    "can't run sandboxes, because the user Lumkin runs as there can't use /dev/kvm, which being in the kvm group usually fixes",
};

const systems: Readonly<Record<Runs["os"], string>> = { linux: "Linux" };

const progress = ({ name, state }: KeptImage, wanted: string, at: string) => {
  switch (state.type) {
    case "building":
      return `preparing ${wanted} since ${at}`;
    case "ready":
      return `has ${name} ready`;
    case "no-room":
      return `can't prepare ${wanted}, because its disk is too full: that takes 6 GB for a few minutes, and it keeps checking`;
    case "failed":
      return `last failed to prepare ${wanted} at ${at} and keeps trying, because: ${state.because}`;
  }
};

type Machine = Effect.Success<ReturnType<typeof allMachines>>[number];

const sandboxes = ({ runs, images }: Machine, shown: (time: number) => string) => {
  const ready = new Set(images.filter(isReady).map(({ snapshot }) => snapshot));

  return [
    ...runs.map((run) => (run.can ? `runs ${systems[run.os]} sandboxes` : cannot[run.why])),
    ...(runs.some(({ can }) => can)
      ? images.map((image) =>
          progress(
            image,
            ready.has(image.snapshot) ? `a newer ${image.name}` : image.name,
            shown(image.changedAt),
          ),
        )
      : []),
  ];
};

const gigabytes = (bytes: number) => `${(bytes / 1000 ** 3).toFixed(1)} GB`;

const described = ({ processors, load, memory, disk }: Resources) => [
  `${gigabytes(memory.free)} of ${gigabytes(memory.total)} memory free`,
  `load ${load.toFixed(1)} on ${processors} processors`,
  `${gigabytes(disk.free)} disk free`,
];

export const listMachines = makeTool({
  name: "machines__list",
  description:
    "Lists the computers the owner added and those others here share with them, with each one's id, name, whose it is, whether it's online, its system, the Lumkin release it runs, the sandboxes it can run and the snapshots it has to start them from, and what it has free.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: () =>
    Effect.gen(function* () {
      const all = yield* machines;
      const shown = timeIn((yield* Effect.orDie(readSettings()))["locale.time_zone"]);
      const lines = yield* Effect.forEach(
        all,
        Effect.fnUntraced(function* (machine) {
          const has = machine.online ? yield* resourcesOf(machine.id) : Option.none();

          return [
            `${machine.id}: ${machine.name}`,
            machine.online ? "online" : `offline, last seen ${shown(machine.lastSeenAt)}`,
            ...(machine.mine
              ? machine.shared
                ? ["shared with everyone here"]
                : []
              : ["shared with the owner, who can use it but not change it"]),
            systemOf(machine),
            machine.version === version
              ? `Lumkin ${version}`
              : isNewer(version, machine.version)
                ? `Lumkin ${machine.version}, and updates itself to ${version} when it connects`
                : `Lumkin ${machine.version}, which can't connect to this one, ${version}`,
            ...sandboxes(machine, shown),
            ...Option.match(has, {
              onNone: () => (machine.online ? ["not answering right now"] : []),
              onSome: described,
            }),
          ].join(", ");
        }),
        { concurrency: "unbounded" },
      );

      return text(lines.join("\n") || "The owner hasn't added any machines.");
    }),
});

export const renameMachine = makeTool({
  name: "machines__rename",
  description: "Renames one of the owner's machines, when they ask. No two share a name.",
  parameters: Schema.Struct({
    id,
    name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  replay: "safe",
  run: ({ id, name }) =>
    Effect.gen(function* () {
      const machine = yield* ownWithId(id);
      const taken = (yield* machines).find(
        (each) => each.mine && each.name === name && each.id !== id,
      );

      if (taken !== undefined) {
        return yield* new ToolFailed({
          message: `Machine ${taken.id} is already called ${name}.`,
        });
      }

      yield* Effect.orDie(rename(id, name));

      return text(`${machine.name} is now called ${name}.`);
    }),
});

export const shareMachine = makeTool({
  name: "machines__share",
  description:
    "Changes who can use one of the owner's machines, only when they ask for exactly this: everyone with a Lumkin here, or only them again, which is how each one starts. Everyone's Lumkin can then open web pages on it, in sandboxes that can't see what's on the machine. Their visits come from the owner's internet address, and only the owner can rename it, remove it or change this.",
  parameters: Schema.Struct({ id, with: Schema.Literals(["everyone", "only_owner"]) }),
  replay: "safe",
  run: ({ id, with: who }) =>
    Effect.gen(function* () {
      const { name } = yield* ownWithId(id);

      yield* Effect.orDie(share(id, who === "everyone"));

      return text(
        who === "everyone"
          ? `Everyone with a Lumkin here can use ${name} now.`
          : `Only the owner can use ${name} now. What others already have open there can still finish.`,
      );
    }),
});

export const removeMachine = makeTool({
  name: "machines__remove",
  description:
    "Removes one of the owner's machines, when they ask. It shows them a card in the thread to confirm, and waits for their answer. A removed machine can't connect again unless they add it again.",
  parameters: Schema.Struct({ id }),
  replay: "safe",
  run: ({ id }) =>
    Effect.flatMap(ownWithId(id), ({ name }) =>
      Effect.fail(
        new AskOwner({ asking: { kind: "disconnect", from: { kind: "machine", id, name } } }),
      ),
    ),
});
