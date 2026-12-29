import { expect, it } from "@effect/vitest";

import type { Disconnecting } from "@lumkin/api";
import { permissionCard, problemWords, wordsFor } from "./asks.ts";

const disconnecting = (from: typeof Disconnecting.Type) => wordsFor({ kind: "disconnect", from });

it("says who else keeps a Google account that is disconnected", () => {
  const google = { kind: "google" as const, account: "ana@example.com" };

  expect(disconnecting({ ...google, usedByOthers: true })).toMatchObject({
    facts: expect.stringContaining("theirs stays connected"),
    note: expect.not.stringContaining("Another Lumkin"),
  });
  expect(disconnecting({ ...google, usedByOthers: false })).toMatchObject({
    facts: expect.stringContaining("its access ends at Google too"),
    note: expect.stringContaining("your threads. Another Lumkin"),
  });
});

it("says who loses Telegram, and who keeps the bot", () => {
  const telegram = { kind: "telegram" as const, account: "lumkin_bot" };
  const stops = "It stops for everyone else here too.";
  const kept = "The bot itself stays yours, in BotFather.";

  expect(disconnecting({ ...telegram, ends: "everyone" })).toMatchObject({
    facts: expect.stringContaining(stops),
    note: kept,
  });
  expect(disconnecting({ ...telegram, ends: "bot" })).toMatchObject({
    facts: expect.not.stringContaining(stops),
    note: kept,
  });
  expect(disconnecting({ ...telegram, ends: "pairing" })).toMatchObject({
    facts: expect.not.stringContaining(stops),
    note: null,
  });
});

it("says what is left of each model that is disconnected", () => {
  const notes = (["claude_plan", "chatgpt_plan", "anthropic_api", "openai_api"] as const).map(
    (provider) => disconnecting({ kind: "model", provider, inUse: false, next: "openai_api" }).note,
  );

  expect(notes).toEqual([
    "You stay signed in to Claude on Lumkin's computer.",
    "To use ChatGPT again, you sign in again.",
    "Lumkin forgets your Anthropic key. The key itself still works until you delete it at Anthropic.",
    "Lumkin forgets your OpenAI key. The key itself still works until you delete it at OpenAI.",
  ]);
});

it("says what tidying email means, and that Lumkin only sends what you approve", () => {
  const { facts } = permissionCard({
    service: "google",
    account: "ana@example.com",
    permission: "organize_email",
  });

  expect(facts).toBe(
    "Archive it and mark it as read, in ana@example.com. Google's page also mentions sending, but Lumkin only sends what you've approved.",
  );
});

it("says why Google's answer wasn't enough", () => {
  const said = (["not-allowed", "left-out"] as const).map((why) =>
    problemWords({ at: 1, why }, "ana@example.com"),
  );

  expect(said).toEqual([
    "Google says you didn't allow it.",
    "Google left out something Lumkin could already do. Try again, and leave everything ticked.",
  ]);
});
