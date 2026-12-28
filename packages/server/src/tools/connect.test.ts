import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { connect } from "./connect.ts";
import { AskOwner, ToolFailed } from "./tool.ts";

const ready: Connector = { name: "search", about: '"search" finds more.' };
const notHere: Connector = {
  name: "google",
  about: '"google" is email.',
  blockedReason: Effect.succeed(Option.some("Google isn't set up here yet.")),
};
const context = { threadId: "thread", callId: "call" };

it("offers what's plugged in, in its own words", () => {
  expect(connect([notHere, ready]).description).toBe(
    'Asks the owner to connect a service, with a card in the thread, and waits for them. "google" is email. "search" finds more.',
  );
});

it.live("shows a card, or says why something can't be connected here", () =>
  Effect.gen(function* () {
    const tool = connect([notHere, ready]);

    expect(
      yield* Effect.flip(tool.run({ service: "search", message: "Want more searches?" }, context)),
    ).toEqual(new AskOwner({ asking: { kind: "search", message: "Want more searches?" } }));
    expect(
      yield* Effect.flip(tool.run({ service: "google", message: "Connect Google?" }, context)),
    ).toEqual(new ToolFailed({ message: "Google isn't set up here yet." }));
  }),
);
