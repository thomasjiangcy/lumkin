import { expect, it } from "vitest";

import { labelFor } from "./labels.ts";

it.each([
  ["claude-sonnet-5-6", "Claude Sonnet 5.6"],
  ["claude-fable-5", "Claude Fable 5"],
  ["claude-haiku-4-5-20251001", "Claude Haiku 4.5 20251001"],
  ["gpt-6.2-sol", "GPT-6.2 Sol"],
  ["gpt-6-luna", "GPT-6 Luna"],
  ["gpt-5.4-mini", "GPT-5.4 Mini"],
  ["gpt-image-2.6-sunburst", "GPT Image 2.6 Sunburst"],
])("names %s for people", (name, label) => {
  expect(labelFor(name)).toBe(label);
});
