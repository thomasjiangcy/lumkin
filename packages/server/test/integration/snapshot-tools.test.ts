import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { changeSnapshot, listSnapshots } from "#tools/snapshots.ts";
import { main } from "./new-database.ts";
import { ServedLumkin } from "./one-person.ts";

const context = { threadId: main, callId: "call" };

it.live("says a server without sandboxes has no snapshot to change", () =>
  Effect.gen(function* () {
    expect(yield* listSnapshots.run({}, context)).toMatchObject([
      { text: expect.stringContaining("Commands on this server run directly on it") },
    ]);
    expect(yield* Effect.flip(changeSnapshot.run({ add: ["pandoc"] }, context))).toMatchObject({
      message: expect.stringContaining("Commands on this server run directly on it"),
    });
  }).pipe(Effect.scoped, Effect.provide(ServedLumkin)),
);
