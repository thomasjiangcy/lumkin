import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, expect, it } from "vitest";

import { seal } from "../src/envelope.ts";
import { runningRelay } from "./running-relay.ts";

let relay: Awaited<ReturnType<typeof runningRelay>>;

beforeAll(async () => {
  relay = await runningRelay();
});

afterAll(() => relay.close());

it("keeps its sign-in to Apple through a restart, until the key is replaced", async () => {
  const signIn = async () => {
    const token = randomBytes(32).toString("hex");
    const response = await relay.ask("/v1/send", {
      address: seal(JSON.stringify(relay.keys), "address", token),
      id: "event-1",
      expiresAt: 1_800_000_000_000,
      urgent: false,
      sealed: "c2VhbGVk",
    });

    expect(response.status).toBe(204);

    return relay.apple.to(token)[0]?.headers.authorization;
  };
  const first = await signIn();

  await relay.restart();
  expect(await signIn()).toBe(first);

  await relay.restart("NEWKEY1234");
  expect(await signIn()).not.toBe(first);
});
