import { expect, it } from "@effect/vitest";

import { declinedResult, notSwitchedResult } from "@lumkin/api";
import { stoppedResult } from "@lumkin/api/events.ts";

import { cardFor, closedText, pressed } from "./cards.ts";

const origin = "https://lumkin.example";
const search = cardFor({ id: 4, capability: "search", switching: null }, 42, origin);
const switching = cardFor(
  { id: 5, capability: "model", switching: { provider: "claude_plan", name: null } },
  42,
  origin,
);

it("asks with Not now, and a link to the ask's page or a Switch button", () => {
  expect(search).toEqual({
    chat_id: 42,
    text: "I need web search for this. You set it up on Lumkin's page.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:4" },
          { text: "Set it up", url: "https://lumkin.example/asks/4" },
        ],
      ],
    },
  });
  expect(switching).toEqual({
    chat_id: 42,
    text: "Switch to your Claude plan? It applies from your next message, in every thread.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:5" },
          { text: "Switch", callback_data: "switch:5" },
        ],
      ],
    },
  });
});

it("shows the page's address when Telegram won't take it as a button", () => {
  expect(cardFor({ id: 4, capability: "search", switching: null }, 42, origin, "text")).toEqual({
    chat_id: 42,
    text: "I need web search for this. You set it up on Lumkin's page:\n\n<code>https://lumkin.example/asks/4</code>",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Not now", callback_data: "no:4" }]] },
  });
});

it("escapes what the card says", () => {
  expect(
    cardFor(
      { id: 6, capability: "model", switching: { provider: "openai_api", name: "a<b>&c" } },
      42,
      origin,
    ).text,
  ).toBe("Switch to a&lt;b&gt;&amp;c? It applies from your next message, in every thread.");
});

it("says how a card was answered, from the call's result", () => {
  const sent = JSON.stringify(search);
  const asked = "I need web search for this. You set it up on Lumkin's page.";

  expect(closedText(sent, declinedResult("search"))).toBe(`${asked}\n\nNot now.`);
  expect(closedText(sent, stoppedResult)).toBe(`${asked}\n\nStopped.`);
  expect(closedText(sent, "Singapore: 25–32°C.")).toBe(`${asked}\n\nConnected.`);
  expect(closedText(JSON.stringify(switching), notSwitchedResult)).toMatch(/\n\nNot now\.$/);
  expect(closedText(JSON.stringify(switching), "The owner switched you.")).toMatch(
    /\n\nSwitched\.$/,
  );
});

it("reads which button was pressed for which ask", () => {
  expect(pressed("no:4")).toEqual({ answer: "decline", askId: 4 });
  expect(pressed("switch:5")).toEqual({ answer: "switch", askId: 5 });
  expect(pressed("switch:")).toBeNull();
  expect(pressed(undefined)).toBeNull();
});
