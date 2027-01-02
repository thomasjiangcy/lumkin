import { expect, it } from "vitest";

import { canChat } from "./openai-api.ts";

it("offers the models that can chat, and not the rest of what OpenAI lists", () => {
  const listed = [
    "gpt-6.2-sol",
    "gpt-6-luna",
    "gpt-6.2-sol-2026-09-01",
    "gpt-5.4-mini",
    "gpt-5.1-chat-latest",
    "gpt-4o-mini-transcribe",
    "gpt-4o-realtime-preview",
    "gpt-image-2.6-sunburst",
    "text-embedding-3-large",
    "whisper-1",
  ];

  expect(listed.filter(canChat)).toEqual(["gpt-6.2-sol", "gpt-6-luna", "gpt-5.4-mini"]);
});
