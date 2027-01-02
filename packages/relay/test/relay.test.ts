import { randomBytes, verify } from "node:crypto";

import { Schema } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";

import { RelayChallenge, RelayRefusal, RelayRegistered } from "@lumkin/api/relay.ts";
import { seal } from "../src/envelope.ts";
import { runningRelay, sealingKey } from "./running-relay.ts";
import { appAttest, type Made } from "./stand-in-app-attest.ts";

let relay: Awaited<ReturnType<typeof runningRelay>>;

beforeAll(async () => {
  relay = await runningRelay();
});

afterAll(() => relay.close());

const newToken = () => randomBytes(32).toString("hex");

const challenge = async () =>
  Schema.decodeUnknownSync(RelayChallenge)(await (await relay.ask("/v1/challenge")).json())
    .challenge;

const registration = async (token: string, made: Partial<Made> = {}) => {
  const given = await challenge();
  const proof = await relay.certificates.prove({
    app: relay.app,
    signed: `${given} ${token}`,
    ...made,
  });

  return { token, challenge: given, ...proof };
};

const register = (body: unknown) => relay.ask("/v1/register", body);

const addressOf = async (token: string) => {
  const response = await register(await registration(token));

  expect(response.status).toBe(200);

  return Schema.decodeUnknownSync(RelayRegistered)(await response.json()).address;
};

const sealedAddress = (token: string) => seal(JSON.stringify(relay.keys), "address", token);

const notification = (address: string, changes: object = {}) => ({
  address,
  id: "event-1",
  expiresAt: 1_800_000_000_000,
  urgent: false,
  sealed: "c2VhbGVk",
  ...changes,
});

const send = (body: unknown) => relay.ask("/v1/send", body);

const reasonOf = async (response: { readonly json: () => Promise<unknown> }) =>
  Schema.decodeUnknownSync(RelayRefusal)(await response.json()).reason;

it("passes a notification from someone's Lumkin to their phone", async () => {
  const token = newToken();
  const address = await addressOf(token);

  expect(address).not.toContain(token);
  expect((await send(notification(address, { urgent: true }))).status).toBe(204);

  const [received] = relay.apple.to(token);

  expect(received?.headers).toMatchObject({
    "apns-topic": "io.github.thomasjiangcy.lumkin",
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-expiration": "1800000000",
    "apns-collapse-id": "event-1",
  });
  expect(JSON.parse(received?.body ?? "")).toEqual({
    aps: {
      alert: { "loc-key": "notifications.new" },
      "mutable-content": 1,
      sound: "default",
      "interruption-level": "time-sensitive",
    },
    sealed: "c2VhbGVk",
  });
});

it("signs in to Apple with its key", async () => {
  const token = newToken();

  await send(notification(sealedAddress(token)));
  const [header = "", claims = "", signature = ""] = (
    relay.apple.to(token)[0]?.headers.authorization ?? ""
  )
    .replace("bearer ", "")
    .split(".");
  const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());

  expect(read(header)).toMatchObject({ alg: "ES256" });
  expect(read(claims)).toMatchObject({ iss: "TEAM123456" });
  expect(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: relay.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
  ).toBe(true);
});

it.for<[string, Partial<Made>]>([
  ["another app", { app: "TEAM123456.com.example.other" }],
  ["another team's build", { app: "OTHER12345.io.github.thomasjiangcy.lumkin" }],
  ["a build run from Xcode", { environment: "appattestdevelop" }],
  ["a build signed for development", { category: 3 }],
  ["a build handed out without Apple", { category: 5 }],
])("turns away %s", async ([, made]) => {
  const response = await register(await registration(newToken(), made));

  expect(response.status).toBe(403);
  expect(await reasonOf(response)).toBe("not-genuine");
});

it("lets in a build from the App Store", async () => {
  expect((await register(await registration(newToken(), { category: 4 }))).status).toBe(200);
});

it("turns away a proof that Apple didn't sign", async () => {
  const token = newToken();
  const given = await challenge();
  const forged = await (await appAttest()).prove({ app: relay.app, signed: `${given} ${token}` });

  expect(await reasonOf(await register({ token, challenge: given, ...forged }))).toBe(
    "not-genuine",
  );
});

it("turns away a proof made for another phone", async () => {
  const taken = await registration(newToken());

  expect(await reasonOf(await register({ ...taken, token: newToken() }))).toBe("not-genuine");
});

it("turns away a challenge that is old or not its own", async () => {
  const keys = JSON.stringify(relay.keys);
  const old = String(Date.now() - 5 * 60 * 1000);

  for (const given of [
    seal(keys, "challenge", old),
    seal(keys, "address", String(Date.now())),
    seal(JSON.stringify([sealingKey("2")]), "challenge", String(Date.now())),
  ]) {
    const token = newToken();
    const proof = await relay.certificates.prove({ app: relay.app, signed: `${given} ${token}` });

    expect(await reasonOf(await register({ token, challenge: given, ...proof }))).toBe(
      "old-challenge",
    );
  }
});

it("still opens addresses sealed with the key before", async () => {
  const token = newToken();
  const earlier = JSON.stringify(relay.keys.slice(1));

  expect((await send(notification(seal(earlier, "address", token)))).status).toBe(204);
  expect(relay.apple.to(token)).toHaveLength(1);
});

it("says an address is gone when it can't open it", async () => {
  const address = sealedAddress(newToken());
  const changed = `${address.slice(0, -4)}${address.endsWith("AAAA") ? "BBBB" : "AAAA"}`;
  const retired = seal(JSON.stringify([sealingKey("0")]), "address", newToken());

  for (const each of [changed, retired, await challenge()]) {
    const response = await send(notification(each));

    expect(response.status).toBe(410);
    expect(await reasonOf(response)).toBe("gone");
  }
});

it.for<[number, string, number, string, string | null]>([
  [410, "Unregistered", 410, "gone", null],
  [400, "BadDeviceToken", 410, "gone", null],
  [400, "DeviceTokenNotForTopic", 410, "gone", null],
  [400, "BadCollapseId", 422, "refused", null],
  [413, "PayloadTooLarge", 422, "refused", null],
  [429, "TooManyRequests", 429, "too-many", "60"],
  [429, "TooManyProviderTokenUpdates", 503, "unavailable", "900"],
  [403, "InvalidProviderToken", 503, "unavailable", "900"],
  [503, "ServiceUnavailable", 503, "unavailable", "900"],
])("passes on what Apple's %i %s means", async ([status, reason, answered, meaning, wait]) => {
  const token = newToken();

  relay.apple.refuse(token, status, reason);
  const response = await send(notification(sealedAddress(token)));

  expect(response.status).toBe(answered);
  expect(response.headers.get("retry-after")).toBe(wait);
  expect(await reasonOf(response)).toBe(meaning);
  expect(relay.logs()).not.toContain(token);
});

it("keeps the largest notification within Apple's limit", async () => {
  const token = newToken();
  const largest = notification(sealedAddress(token), {
    id: "a".repeat(64),
    urgent: true,
    sealed: `${"A".repeat(3898)}==`,
  });

  expect((await send(largest)).status).toBe(204);
  expect(Buffer.byteLength(relay.apple.to(token)[0]?.body ?? "")).toBeLessThanOrEqual(4096);
});

it("holds back a Lumkin that sends too much to one phone", async () => {
  const [busy, quiet] = [newToken(), newToken()];
  const address = sealedAddress(busy);
  const answers = await Promise.all(
    Array.from({ length: 61 }, () => send(notification(address)).then(({ status }) => status)),
  );

  expect(new Set(answers)).toEqual(new Set([204, 429]));
  expect((await send(notification(sealedAddress(quiet)))).status).toBe(204);
});

it.for<[string, string, unknown]>([
  ["words that aren't JSON", "/v1/send", "hello"],
  ["a notification with readable text", "/v1/send", { text: "Hello" }],
  ["more than it could need", "/v1/register", "a".repeat(40_000)],
])("doesn't read %s", async ([, path, body]) => {
  const response = await relay.ask(path, body);

  expect(response.status).toBe(400);
  expect(await reasonOf(response)).toBe("unreadable");
});

it("has nothing at other addresses", async () => {
  expect((await relay.ask("/")).status).toBe(404);
  expect((await relay.ask("/v1/send")).status).toBe(404);
});
