import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import type { Connection, Connector } from "#connections/connectors.ts";
import { disconnect } from "./disconnect.ts";
import { AskOwner, ToolFailed } from "./tool.ts";

const context = { threadId: "thread", callId: "call" };
const card = (account: string) => ({ kind: "google", account, usedByOthers: false }) as const;
const google = (account: string) => ({ ...card(account), refused: true });
const connector = (
  name: Connector["name"],
  connections: ReadonlyArray<Connection>,
  blocked?: string,
): Connector => ({
  name,
  about: name,
  blockedReason: Effect.succeed(Option.fromUndefinedOr(blocked)),
  connections: Effect.succeed(connections),
  disconnect: () => Effect.succeed({ result: "Gone." }),
});
const tool = (...connectors: ReadonlyArray<Connector>) => {
  const made = disconnect(connectors);

  return (service: Connector["name"], account?: string) =>
    Effect.flip(made.run(account === undefined ? { service } : { service, account }, context));
};
const asks = (from: Extract<AskOwner["asking"], { kind: "disconnect" }>["from"]) =>
  new AskOwner({ asking: { kind: "disconnect", from } });
const fails = (message: string) => new ToolFailed({ message });

it.live("asks about the one that's connected, and which when there are several", () =>
  Effect.gen(function* () {
    const one = tool(connector("google", [google("ana@example.com")]));
    const two = tool(connector("google", [google("ana@example.com"), google("bo@example.com")]));

    expect(yield* one("google")).toEqual(asks(card("ana@example.com")));
    expect(yield* two("google", "bo@example.com")).toEqual(asks(card("bo@example.com")));
    expect(yield* two("google")).toEqual(
      fails("Say which account: ana@example.com or bo@example.com."),
    );
    expect(yield* two("google", "cy@example.com")).toEqual(
      fails("cy@example.com isn't connected. Connected: ana@example.com, bo@example.com."),
    );
  }),
);

it.live("needs no account for a service that has none", () =>
  Effect.gen(function* () {
    const search = { kind: "search", withKey: true } as const;
    const run = tool(connector("search", [{ ...search, refused: false }]));

    expect(yield* run("search")).toEqual(asks(search));
    expect(yield* run("search", "mine")).toEqual(asks(search));
  }),
);

it.live("says when nothing is connected, and why nothing can be", () =>
  Effect.gen(function* () {
    const run = tool(
      connector("search", []),
      connector("transcription", [], "Only Ana can set that up."),
    );

    expect(yield* run("search")).toEqual(fails("search isn't connected."));
    expect(yield* run("transcription")).toEqual(fails("Only Ana can set that up."));
  }),
);
