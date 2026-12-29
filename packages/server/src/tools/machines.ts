import { DateTime, Effect, Option, Schema } from "effect";

import { allMachines, rename, resourcesOf, systemOf } from "#machines/machines.ts";
import type { Resources } from "#machines/resources.ts";
import type { LumkinBaseState } from "#sandbox/lumkin-base.ts";
import { isNewer } from "#releases/releases.ts";
import { readSettings } from "#settings.ts";
import { version } from "#version.ts";
import { AskOwner, makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const machines = Effect.orDie(allMachines());

const withId = Effect.fnUntraced(function* (id: string) {
  const all = yield* machines;
  const machine = all.find((each) => each.id === id);

  if (machine === undefined) {
    const known = all.map((each) => `${each.id} (${each.name})`).join(", ");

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

const cannot: Readonly<Record<Extract<LumkinBaseState, { type: "cannot" }>["why"], string>> = {
  system: "can't run sandboxes, because there's none for its kind of computer",
  virtualization:
    "can't run sandboxes, because it has no /dev/kvm: virtualization is missing or turned off",
  permission:
    "can't run sandboxes, because the user Lumkin runs as there can't use /dev/kvm, which being in the kvm group usually fixes",
  room: "can't run sandboxes, because its disk is too full to get ready, which takes 6 GB for a few minutes, and keeps checking",
};

const sandboxes = (base: LumkinBaseState, at: string) => {
  switch (base.type) {
    case "absent":
      return "not ready to run sandboxes yet";
    case "preparing":
      return `getting ready to run sandboxes since ${at}`;
    case "ready":
      return "ready to run sandboxes";
    case "cannot":
      return cannot[base.why];
    case "failed":
      return `last failed to get ready to run sandboxes at ${at} and keeps trying, because: ${base.because}`;
  }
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
    "Lists the computers the owner added, with each one's id, name, whether it's online, its system, the Lumkin release it runs, whether it can run sandboxes, and what it has free.",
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
            systemOf(machine),
            machine.version === version
              ? `Lumkin ${version}`
              : isNewer(version, machine.version)
                ? `Lumkin ${machine.version}, and updates itself to ${version} when it connects`
                : `Lumkin ${machine.version}, which can't connect to this one, ${version}`,
            ...Option.match(machine.setup, {
              onNone: () => [],
              onSome: (setup) => [sandboxes(setup, shown(machine.setupAt ?? 0))],
            }),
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
      const machine = yield* withId(id);
      const taken = (yield* machines).find((each) => each.name === name && each.id !== id);

      if (taken !== undefined) {
        return yield* new ToolFailed({
          message: `Machine ${taken.id} is already called ${name}.`,
        });
      }

      yield* Effect.orDie(rename(id, name));

      return text(`${machine.name} is now called ${name}.`);
    }),
});

export const removeMachine = makeTool({
  name: "machines__remove",
  description:
    "Removes one of the owner's machines, when they ask. It shows them a card in the thread to confirm, and waits for their answer. A removed machine can't connect again unless they add it again.",
  parameters: Schema.Struct({ id }),
  replay: "safe",
  run: ({ id }) =>
    Effect.flatMap(withId(id), ({ name }) =>
      Effect.fail(
        new AskOwner({ asking: { kind: "disconnect", from: { kind: "machine", id, name } } }),
      ),
    ),
});
