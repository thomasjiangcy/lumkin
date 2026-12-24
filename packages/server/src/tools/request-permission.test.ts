import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import type { Permission } from "@lumkin/api/providers.ts";
import type { Connector } from "#connections/connectors.ts";
import { requestPermission } from "./request-permission.ts";
import { AskOwner, ToolFailed } from "./tool.ts";

const context = { threadId: "thread", callId: "call" };
const ana = "ana@example.com";

const asking = (allowed: Option.Option<ReadonlyArray<typeof Permission.Type>>) => {
  const connector: Connector = {
    name: "google",
    about: "google",
    connections: Effect.succeed([
      { kind: "google", account: ana, usedByOthers: false, refused: false },
    ]),
    permissions: () => Effect.succeed(allowed),
  };

  return Effect.flip(
    requestPermission([connector]).run({ service: "google", permission: "change_events" }, context),
  );
};

it.live("asks only for what isn't allowed yet", () =>
  Effect.gen(function* () {
    expect(yield* asking(Option.some(["read_calendars"]))).toEqual(
      new AskOwner({
        asking: {
          kind: "permission",
          service: "google",
          account: ana,
          permission: "change_events",
        },
      }),
    );
    expect(yield* asking(Option.some(["change_events"]))).toEqual(
      new ToolFailed({ message: `The owner already lets you change events in ${ana}.` }),
    );
  }),
);

it.live("sends them to sign in again when the account no longer lets Lumkin in", () =>
  Effect.gen(function* () {
    expect(yield* asking(Option.none())).toEqual(
      new ToolFailed({
        message: `${ana} no longer lets you in. The owner can sign in again with settings__connect.`,
      }),
    );
  }),
);
