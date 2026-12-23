import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";

import { ModelProvider } from "../api/src/providers.ts";
import { failureWords } from "../web/src/domain/failures.ts";
import { connectedWords, summaryOf, type ToolWords, toolWords } from "../web/src/domain/thread.ts";

const source = readFileSync(join(import.meta.dirname, "../web/src/domain/thread.ts"), "utf8");
const tools = new Set(
  [
    ...source
      .slice(source.indexOf("export const toolWords"), source.indexOf("export const thoughtOf"))
      .matchAll(/case "(\w+)":/g),
  ].map(([, tool = ""]) => tool),
);

const values = {
  command: "ls",
  path: "notes/trip.md",
  url: "https://example.com",
  objective: "trains",
  pattern: "error",
  name: "Morning summary",
  title: "Dentist",
};

const calls = [
  ...[...tools, "something_new"].map((tool) => ({ tool, arguments: values })),
  ...["model", "telegram", "transcription", "files", "google"].map((service) => ({
    tool: "connect",
    arguments: { service },
  })),
  ...["search", "telegram", "transcription", "google", ...ModelProvider.literals].map(
    (service) => ({ tool: "disconnect", arguments: { service } }),
  ),
  { tool: "disconnect", arguments: { service: "google", account: "ana@example.com" } },
  ...["gmail.search({})", "calendar.list ()", "gmail"].map((code) => ({
    tool: "codemode",
    arguments: { code },
  })),
];

const connected = [
  ...ModelProvider.literals.map((provider) => ({ kind: "model" as const, provider })),
  { kind: "google" as const, account: "ana@example.com" },
  { kind: "telegram" as const, account: "lumkin_bot" },
  { kind: "search" as const },
  { kind: "transcription" as const },
  { kind: "machine" as const, name: "Studio" },
  { kind: "ios" as const },
  { kind: "large-files" as const },
  ...(["moved", "deleted-old", "changed-key"] as const).map((did) => ({
    kind: "files" as const,
    did,
  })),
  { kind: "invite" as const, name: "Ana" },
];

const reasons = [
  "QuotaExhaustedError",
  "AuthenticationError",
  "RateLimitError",
  "InternalProviderError",
  "NetworkError",
  "TimeoutError",
  "ContentPolicyError",
  "SomethingNew",
];

const failures = [
  { message: "Went wrong.", retryable: false },
  ...ModelProvider.literals.flatMap((provider) =>
    reasons.flatMap((reason) =>
      [{}, { resetAt: 1_900_000_000_000 }].map((reset) => ({
        message: "Went wrong.",
        retryable: false,
        reason,
        provider,
        ...reset,
      })),
    ),
  ),
];

const summary = (words: ToolWords, count: number, state: "done" | "waiting" | "skipped" = "done") =>
  summaryOf(
    Array.from({ length: count }, (_, index) => ({
      kind: "tool",
      key: String(index),
      words,
      state,
      outputIn: null,
      failed: false,
    })),
  );

it("gives the app's tests what the page says, for the app to say the same", async () => {
  const words = {
    tools: calls.map((call) => {
      const said = toolWords(call.tool, call.arguments);
      const { doing, did, code } = said;

      return {
        ...call,
        doing,
        did,
        code,
        done: [1, 2, 3].map((count) => summary(said, count)),
        waiting: summary(said, 1, "waiting"),
        skipped: summary(said, 1, "skipped"),
      };
    }),
    connected: connected.map((made) => ({ connected: made, words: connectedWords(made) })),
    failures: failures.map((why) => ({
      why,
      ...failureWords(why, { resets: () => "RESETS", until: () => "UNTIL" }),
    })),
  };

  await expect(`${JSON.stringify(words, null, 2)}\n`).toMatchFileSnapshot("LumkinTests/page.json");
});
