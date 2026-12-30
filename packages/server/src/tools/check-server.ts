import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect } from "effect";

import { Backups } from "#backups/backups.ts";
import { backupsStatus } from "#backups/status.ts";
import { dataDirectory } from "#data-directory.ts";
import { diskLeft } from "#disk.ts";
import { processes } from "#processes.ts";
import { sandboxesHold, usual } from "#sealed/limits.ts";
import {
  type Left,
  lowDisk,
  lowMemory,
  serverCondition,
  written,
} from "#server-condition/condition.ts";
import { diskUse } from "#server-condition/disk-use.ts";
import { memoryByProgram } from "#server-condition/memory-use.ts";
import { ownersZone } from "#settings.ts";
import { makeTool, noArguments, text } from "./tool.ts";

const howToGoBack =
  "Going back to one replaces everything, and is done outside this chat: they stop Lumkin, run `lumkin restore` on a new server and type in their recovery code there.";

const worthNaming = 1000 ** 2;

const aboutUse = Effect.gen(function* () {
  const data = yield* dataDirectory;
  const { used: inUse } = yield* diskLeft(data);
  const used = yield* diskUse(data);
  const others = inUse - used.reduce((sum, { bytes }) => sum + bytes, 0);

  return [
    "What uses the disk:",
    ...used
      .filter(({ bytes }) => bytes >= worthNaming)
      .map(({ kind, bytes }) => `- ${kind}: ${written(bytes)}`),
    `- Everything else on this server: ${written(Math.max(0, others))}. Lumkin can't look into it. Whoever can log in to the server sees it with \`sudo du -xh --max-depth=2 / | sort -h | tail -20\`.`,
  ];
}).pipe(
  Effect.provide(NodeServices.layer),
  Effect.catchCause((cause) =>
    Effect.as(Effect.logWarning("Couldn't add up what uses the disk", cause), [
      "What uses the disk couldn't be added up.",
    ]),
  ),
);

const mostNamed = 6;

const aboutMemory = Effect.gen(function* () {
  const [running, sandboxes] = yield* Effect.all([
    Effect.promise(processes),
    sandboxesHold(usual.slice),
  ]);

  return [
    "What uses the most memory:",
    ...memoryByProgram(running, process.pid, sandboxes)
      .filter(({ bytes }) => bytes >= worthNaming)
      .slice(0, mostNamed)
      .map(({ name, bytes }) => `- ${name}: ${written(bytes)}`),
  ];
}).pipe(Effect.provide(NodeServices.layer));

const aboutRoom = Effect.gen(function* () {
  const { disk, memory } = yield* serverCondition;
  const left = (what: string, now: Left, low: number) =>
    `${what}: ${written(now.free)} of ${written(now.total)} is left${now.free < low ? ", which is low" : ""}.`;

  return [
    left("Room on its disk", disk, lowDisk(disk)),
    ...(yield* aboutUse),
    ...(memory === null
      ? []
      : [left("Memory", memory, lowMemory(memory)), ...(yield* aboutMemory)]),
    `Everything Lumkin keeps is in ${yield* dataDirectory}.`,
  ];
});

export const checkServer = makeTool({
  name: "settings__check_server",
  description:
    "Checks the server this Lumkin runs on: how much room and memory it has left, what uses them, whether everything is backed up and up to when, and which earlier times it could go back to.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: () =>
    Effect.gen(function* () {
      const { on } = yield* backupsStatus;
      const room = yield* Effect.orDie(aboutRoom);

      if (on === null) {
        return text([...room, "Backups are off. Everything is only on this server."].join("\n"));
      }
      const zone = yield* Effect.orDie(ownersZone);
      const at = (time: number) =>
        Temporal.Instant.fromEpochMilliseconds(time)
          .toZonedDateTimeISO(zone)
          .toPlainDateTime()
          .toString({ smallestUnit: "minute" })
          .replace("T", " ");
      const kept = yield* (yield* Backups).kept.pipe(Effect.orElseSucceed(() => []));

      return text(
        [
          ...room,
          `Backups go to the bucket ${on.name} at ${on.host}, every 5 minutes.`,
          on.safeUpTo === null
            ? "The first one isn't finished, so nothing is backed up yet."
            : `Everything up to ${at(on.safeUpTo)} is backed up. Anything later isn't yet.`,
          ...(on.trouble === null ? [] : [`The last try failed: ${on.trouble}.`]),
          ...(on.damaged ? ["Part of the backup is damaged. A new, empty bucket is safest."] : []),
          ...(kept.length === 0
            ? []
            : [
                `They could go back to: ${kept.map((each) => at(each.at)).join(", ")}.`,
                howToGoBack,
              ]),
        ].join("\n"),
      );
    }),
});
