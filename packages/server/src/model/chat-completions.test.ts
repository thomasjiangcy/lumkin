import { expect, it } from "@effect/vitest";
import { Prompt } from "effect/ai";

import { inChat } from "./chat-completions.ts";
import { canChat, signingOthersCalls } from "./providers/google-api.ts";

const signed = { "openai-compat": { extraContent: { google: { thought_signature: "sig" } } } };
const call = (id: string, options = {}) =>
  ({ type: "tool-call", id, name: "look", params: {}, providerExecuted: false, options }) as const;

it("sends a picture from a tool's result after the result, where the chat format takes it", () => {
  const picture = { type: "file", mediaType: "image/jpeg", data: new Uint8Array([1]) } as const;
  const { content } = Prompt.make(
    inChat([
      { role: "assistant", content: [call("one")] },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "one",
            name: "look",
            isFailure: false,
            result: "A page",
            modelOutput: [{ type: "text", text: "A page" }, picture],
          },
        ],
      },
    ]),
  );

  expect(content.map(({ role }) => role)).toEqual(["assistant", "tool", "user"]);
  expect(content[2]).toMatchObject({ content: [picture] });
});

it("leaves out what another provider's model was thinking", () => {
  const { content } = Prompt.make(
    inChat([
      {
        role: "assistant",
        content: [
          {
            type: "reasoning",
            text: "Hm.",
            options: { anthropic: { info: { type: "thinking", signature: "sig" } } },
          },
          { type: "text", text: "Hello." },
        ],
      },
    ]),
  );

  expect(content).toMatchObject([{ content: [{ type: "text", text: "Hello." }] }]);
});

it("marks the first call of a step that another model made, and keeps Google's own marks", () => {
  const prompt = Prompt.make([
    { role: "assistant", content: [call("theirs"), call("theirs-too")] },
    { role: "assistant", content: [call("google", signed), call("google-too")] },
  ]);
  const marks = signingOthersCalls(prompt).content.map(({ content }) =>
    typeof content === "string" ? [] : content.map(({ options }) => options),
  );

  expect(marks).toEqual([
    [
      {
        "openai-compat": {
          extraContent: { google: { thought_signature: "skip_thought_signature_validator" } },
        },
      },
      {},
    ],
    [signed, {}],
  ]);
});

it.each([
  ["gemini-helium", true],
  ["gemini-4-carbon", true],
  ["gemini-3.5-flash-lite", true],
  ["gemini-3.1-pro-preview", true],
  ["gemini-nano-banana-3", false],
  ["gemini-3.1-flash-image", false],
  ["gemini-3.1-pro-preview-customtools", false],
  ["gemini-embedding-2", false],
  ["gemma-4-27b-it", false],
])("lists %s as a model to think with: %s", (name, listed) => {
  expect(canChat(name)).toBe(listed);
});
