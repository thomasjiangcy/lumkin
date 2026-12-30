import { DateTime, Duration, Effect, Option, Schema } from "effect";

import { nameOf } from "#control/members.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { Member } from "#member/member.ts";
import { written } from "#server-condition/condition.ts";
import { ownersZone } from "#settings.ts";
import { isReady, lumkinBase, lumkinWorkspace } from "#snapshots/image.ts";
import { allImages, type KeptImage } from "#snapshots/images.ts";
import { PackageName, SnapshotPackages } from "#snapshots/packages.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const waitsFor = Duration.minutes(3);
const mostAtOnce = 20;

const notHere =
  "Commands on this server run directly on it, not in a sandbox, so its snapshot isn't used. A program they need is installed on the server itself, by whoever runs it.";

const stateOf = (
  { state, changedAt }: KeptImage,
  newer: boolean,
  shown: (at: number) => string,
) => {
  const which = newer ? "A newer one" : "It";

  switch (state.type) {
    case "ready":
      return `Built ${shown(state.builtAt)}${state.size === null ? "" : `, ${written(state.size)}`}. Built again every week, for updates.`;
    case "building":
      return `${which} is being built since ${shown(changedAt)}.`;
    case "no-room":
      return `${which} can't be built, because the server's disk is too full. Lumkin keeps checking.`;
    case "failed":
      return `${which} couldn't be built at ${shown(changedAt)}, because: ${state.because} Lumkin tries again every day, and as soon as the packages change.`;
  }
};

export const listSnapshots = makeTool({
  name: "snapshots__list",
  description:
    "Lists the snapshots sandboxes start from, with the programs in them, who added which, and whether the last build worked.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: () =>
    Effect.gen(function* () {
      const { serverImage } = yield* Workspaces;
      const { all } = yield* SnapshotPackages;
      const zone = yield* ownersZone;
      const shown = (at: number) =>
        Option.match(DateTime.setZoneNamed(DateTime.makeUnsafe(at), zone), {
          onNone: () => DateTime.formatIso(DateTime.makeUnsafe(at)),
          onSome: DateTime.formatIsoZoned,
        });
      const images = (yield* allImages()).filter(
        ({ snapshot, machineId }) => snapshot === lumkinWorkspace.id && machineId === null,
      );
      const added = yield* Effect.forEach(
        (yield* all).filter(({ snapshot }) => snapshot === lumkinWorkspace.id),
        ({ name, memberId, createdAt }) =>
          Effect.map(
            nameOf(memberId),
            (who) => `${name} (by ${who ?? "someone here"}, ${shown(createdAt)})`,
          ),
      );

      return text(
        [
          `${lumkinWorkspace.name}: what commands on this server run in, for everyone here.`,
          ...Option.match(serverImage, {
            onNone: () => [notHere],
            onSome: ({ comesWith }) => [
              ...images.map((image) => stateOf(image, images.some(isReady), shown)),
              `Comes with: ${comesWith.join(", ")}.`,
              `Added: ${added.join(", ") || "nothing"}.`,
            ],
          }),
          "",
          `${lumkinBase.name}: what web pages on machines open in. Nothing can be added to it. machines__list says which machines have it.`,
        ].join("\n"),
      );
    }).pipe(Effect.orDie),
});

const names = Schema.Array(PackageName).check(Schema.isMaxLength(mostAtOnce));

export const changeSnapshot = makeTool({
  name: "snapshots__change",
  description: `Adds programs to ${lumkinWorkspace.name}, the snapshot commands on this server run in, or takes them out. What's added is there in every sandbox from then on, for everyone here, instead of being installed each time. Add one when work will need it again, not for a single use, and take out one that somebody else added only when they agree or it stops the snapshot from being built. It only takes packages from Debian, by their names there. It waits for the new snapshot to be built, which can take a few minutes. If that doesn't work, sandboxes keep starting from the one before.`,
  parameters: Schema.Struct({
    add: Schema.optionalKey(names),
    remove: Schema.optionalKey(names),
  }),
  replay: "safe",
  run: ({ add = [], remove = [] }) =>
    Effect.gen(function* () {
      const { serverImage } = yield* Workspaces;
      const packages = yield* SnapshotPackages;
      const { id: memberId } = yield* Member;

      if (Option.isNone(serverImage)) {
        return yield* new ToolFailed({ message: notHere });
      }
      const { comesWith, settled, tryAdding } = serverImage.value;
      const there = (yield* packages.all)
        .filter(({ snapshot }) => snapshot === lumkinWorkspace.id)
        .map(({ name }) => name);
      const fixed = remove.filter((name) => comesWith.includes(name));
      const missing = remove.filter((name) => !there.includes(name));
      const adding = add.filter((name) => !there.includes(name) && !comesWith.includes(name));

      if (fixed.length > 0) {
        return yield* new ToolFailed({
          message: `Always part of the snapshot, so it can't be taken out: ${fixed.join(", ")}.`,
        });
      }
      if (missing.length > 0) {
        return yield* new ToolFailed({
          message: `Not one of the packages that were added: ${missing.join(", ")}. Added are: ${there.join(", ") || "none"}.`,
        });
      }
      if (adding.length === 0 && remove.length === 0) {
        return text("Nothing to change: all of that is already in the snapshot.");
      }
      if (adding.length > 0) {
        yield* Effect.mapError(
          tryAdding(adding),
          ({ message }) =>
            new ToolFailed({
              message: `Nothing was changed, because trying it failed: ${message}`,
            }),
        );
      }
      yield* Effect.orDie(
        packages.change({ snapshot: lumkinWorkspace.id, add: adding, remove, memberId }),
      );
      const state = yield* Effect.timeoutOption(settled, waitsFor);

      return yield* Option.match(state, {
        onNone: () =>
          Effect.succeed(
            text("Changed. The snapshot is still being built; snapshots__list says how it went."),
          ),
        onSome: (state) => {
          if (state.type === "ready") {
            return Effect.succeed(
              text(
                `Changed, and the new snapshot is ready${state.size === null ? "" : `: ${written(state.size)}`}. New sandboxes start from it. One that's open now keeps what it has until it has gone unused for five minutes, so to use an added program right away, also install it there with apt-get.`,
              ),
            );
          }
          const why =
            state.type === "failed" ? state.because : "The server's disk is too full to build it.";

          return Effect.fail(
            new ToolFailed({
              message: `The list is changed, but the new snapshot couldn't be built: ${why} Sandboxes keep starting from the one before. If a package is the cause, take it out again.`,
            }),
          );
        },
      });
    }),
});
