import { Prompt } from "effect/ai";

import type { Content, File } from "@lumkin/api/content.ts";
import type { Event } from "./events.ts";

type ToolCall = { readonly id: string; readonly name: string };
type ToolResult = { readonly content: typeof Content.Type; readonly isError: boolean };

const describeFile = ({ name, mediaType, size }: typeof File.Type) =>
  `${name === undefined ? "A file" : `The file "${name}"`} (${mediaType}, ${size} bytes) can't be shown yet.`;

const toText = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : describeFile(part)));

/** What the model is sent, built from the log alone. */
export const buildPrompt = (events: ReadonlyArray<Event>, instructions: string): Prompt.Prompt => {
  const messages: Array<Prompt.MessageEncoded> = [{ role: "system", content: instructions }];
  let calls: ReadonlyArray<ToolCall> = [];
  const started = new Set<string>();
  const results = new Map<string, ToolResult>();

  // Providers refuse a conversation that goes on before every tool call has a result.
  const answerCalls = () => {
    if (calls.length === 0) {
      return;
    }

    messages.push({
      role: "tool",
      content: calls.map(({ id, name }) => {
        const result = results.get(id);

        return {
          type: "tool-result",
          id,
          name,
          isFailure: result?.isError ?? true,
          result:
            result === undefined
              ? started.has(id)
                ? "This tool was started, but its outcome is unknown."
                : "This tool was not run."
              : toText(result.content).join("\n"),
        };
      }),
    });

    calls = [];
    started.clear();
    results.clear();
  };

  for (const event of events) {
    switch (event.type) {
      case "input": {
        answerCalls();
        messages.push({
          role: "user",
          content: toText(event.data.content).map((text) => ({ type: "text", text })),
        });
        break;
      }
      case "model-responded": {
        const { content, stopReason } = event.data;

        // Kept in the log, but not sent to a model again.
        if (stopReason === "error" || stopReason === "aborted") {
          break;
        }

        answerCalls();
        // Each provider reads only its own key of `options`, so data meant for another is ignored.
        messages.push({
          role: "assistant",
          content: content.map((part): Prompt.AssistantMessagePartEncoded => {
            const options = part.providerData === undefined ? {} : { options: part.providerData };

            switch (part.type) {
              case "text":
                return { type: "text", text: part.text, ...options };
              case "thinking":
                return { type: "reasoning", text: part.thinking, ...options };
              case "toolCall":
                return {
                  type: "tool-call",
                  id: part.id,
                  name: part.name,
                  params: part.arguments,
                  ...options,
                };
            }
          }),
        });
        calls = content.flatMap((part) =>
          part.type === "toolCall" ? [{ id: part.id, name: part.name }] : [],
        );
        break;
      }
      case "tool-started": {
        started.add(event.data.toolCallId);
        break;
      }
      case "tool-finished": {
        results.set(event.data.toolCallId, event.data);
        break;
      }
      case "turn-finished": {
        break;
      }
      case "compacted": {
        // Nothing writes these yet. Using one comes with compaction.
        break;
      }
    }
  }

  answerCalls();

  return Prompt.make(messages);
};
