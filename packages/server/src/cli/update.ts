import * as sea from "node:sea";

import { Effect } from "effect";

import { isRelease, Releases } from "#releases/releases.ts";
import { UpdateFailed } from "#releases/update.ts";
import { updateFrom } from "#releases/update-service.ts";
import { version } from "#version.ts";

const terminalClosed = Effect.callback<never, UpdateFailed>((resume) => {
  const closed = () =>
    resume(new UpdateFailed({ message: "The terminal was closed, so the update stopped." }));

  process.on("SIGHUP", closed);

  return Effect.sync(() => process.off("SIGHUP", closed));
});

export const untilTerminalCloses = Effect.raceFirst(terminalClosed);

export const update = Effect.gen(function* () {
  const { address } = yield* Releases;

  if (!sea.isSea() || !isRelease(version)) {
    return yield* new UpdateFailed({
      message: `This isn't a release of Lumkin, so it can't update itself. Get one from ${address}/latest.`,
    });
  }

  yield* untilTerminalCloses(updateFrom(process.execPath, version));
});
