import { expect, it } from "@effect/vitest";

import { stoppedResult } from "@lumkin/api/events.ts";

import * as Failures from "#model/failures.ts";
import { cardFor, closedText, failureNotice, pressed } from "./cards.ts";

const origin = "https://lumkin.example";
const google = cardFor(
  { id: 4, ask: { toolCallId: "call", kind: "google" }, ranOut: false },
  42,
  origin,
);
const search = cardFor(
  { id: 7, ask: { toolCallId: "call", kind: "search" }, ranOut: false },
  42,
  origin,
);
const switching = cardFor(
  {
    id: 5,
    ask: {
      toolCallId: "call",
      kind: "switch-model",
      question: "Switch to your Claude plan?",
      cost: "",
    },
    ranOut: false,
  },
  42,
  origin,
);

it("asks with Not now, and a link to the ask's page or a Switch button", () => {
  expect(google).toEqual({
    chat_id: 42,
    text: "I need Google for this. You set it up on Lumkin's page.",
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
  expect(
    cardFor(
      { id: 4, ask: { toolCallId: "call", kind: "google" }, ranOut: false },
      42,
      origin,
      "text",
    ),
  ).toEqual({
    chat_id: 42,
    text: "I need Google for this. You set it up on Lumkin's page:\n\n<code>https://lumkin.example/asks/4</code>",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Not now", callback_data: "no:4" }]] },
  });
});

it("asks before searching with Parallel's free tier, and offers a key once it runs out", () => {
  expect(search).toEqual({
    chat_id: 42,
    text: "I'd like to search the web with Parallel for this. It's free up to a limit, and what I search for goes to Parallel.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:7" },
          { text: "Search with Parallel", callback_data: "search:7" },
        ],
      ],
    },
  });
  expect(
    cardFor({ id: 7, ask: { toolCallId: "call", kind: "search" }, ranOut: true }, 42, origin),
  ).toEqual({
    chat_id: 42,
    text: "Parallel's free searches have run out for now. I can search again later, or now if you sign in to Parallel on Lumkin's page.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Not now", callback_data: "no:7" },
          { text: "Sign in to Parallel", url: "https://lumkin.example/asks/7" },
        ],
      ],
    },
  });
});

it("escapes what the card says", () => {
  expect(
    cardFor(
      {
        id: 6,
        ask: {
          toolCallId: "call",
          kind: "switch-model",
          question: "Switch to a<b>&c?",
          cost: "",
        },
        ranOut: false,
      },
      42,
      origin,
    ).text,
  ).toBe("Switch to a&lt;b&gt;&amp;c? It applies from your next message, in every thread.");
});

it("says how a card was answered, from the recorded answer", () => {
  const sent = JSON.stringify(google);
  const asked = "I need Google for this. You set it up on Lumkin's page.";

  expect(closedText(sent, "The owner said no.", false)).toBe(`${asked}\n\nNot now.`);
  expect(closedText(sent, stoppedResult, null)).toBe(`${asked}\n\nStopped.`);
  expect(closedText(sent, "The owner connected you@gmail.com.", true)).toBe(
    `${asked}\n\nConnected.`,
  );
  expect(closedText(JSON.stringify(search), "Singapore: 25–32°C.", null)).toMatch(
    /\n\nSearching with Parallel\.$/,
  );
  expect(closedText(JSON.stringify(switching), "The owner said no.", false)).toMatch(
    /\n\nNot now\.$/,
  );
  expect(closedText(JSON.stringify(switching), "The owner switched you.", true)).toMatch(
    /\n\nSwitched\.$/,
  );
});

it("reads which button was pressed for which ask", () => {
  expect(pressed("no:4")).toEqual({ answer: "decline", askId: 4 });
  expect(pressed("switch:5")).toEqual({ answer: "switch", askId: 5 });
  expect(pressed("search:7")).toEqual({ answer: "search", askId: 7 });
  expect(pressed("switch:")).toBeNull();
  expect(pressed(undefined)).toBeNull();
});

const failed = (
  reason: string,
  resetAt: number | null = null,
  explained: { name: string; connection: string; failures: Failures.Explanations } = {
    name: "OpenAI",
    connection: "openai_api",
    failures: {},
  },
) => ({
  message: "Incorrect API key provided.",
  retryable: false,
  reason,
  ...(resetAt === null ? {} : { resetAt }),
  ...Failures.explain(explained, reason),
});
const now = 1_800_000_000_000;

it("tells the owner on Telegram why Lumkin couldn't reply", () => {
  expect(failureNotice(failed("InternalProviderError"), 42, origin, now)).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin couldn't reply. OpenAI had a problem on its side. Send a message to try again.",
    parse_mode: "HTML",
  });
  expect(failureNotice(failed("RateLimitError", now + 5 * 60_000), 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't reply. OpenAI has had too many requests. It asked to wait about 5 minutes. Send a message then to try again.",
  );
  expect(failureNotice(null, 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't finish this. Send a message to try again.",
  );
  expect(failureNotice(failed("SomethingNew"), 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't reply. OpenAI couldn't answer this. Send a message to try again.\n\nIncorrect API key provided.",
  );
});

it("links Lumkin's page when the model needs connecting again", () => {
  expect(failureNotice(failed("AuthenticationError"), 42, origin, now)).toEqual({
    chat_id: 42,
    text: "⚠️ OpenAI didn't accept Lumkin's connection. Connect it again on Lumkin's page, then send a message to carry on.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Connect it again", url: origin }]] },
  });
  expect(failureNotice(failed("AuthenticationError"), 42, origin, now, "text").text).toBe(
    "⚠️ OpenAI didn't accept Lumkin's connection. Connect it again on Lumkin's page, then send a message to carry on:\n\n<code>https://lumkin.example</code>",
  );
});

it("words the ChatGPT plan's limit and lapsed sign-in as a plan's", () => {
  const chatGpt = (reason: string) =>
    failed(reason, null, {
      name: "ChatGPT",
      connection: "chatgpt_plan",
      failures: Failures.plan("ChatGPT"),
    });

  expect(failureNotice(chatGpt("QuotaExhaustedError"), 42, origin, now).text).toBe(
    "⚠️ Lumkin couldn't reply. You've reached your ChatGPT plan's usage limit. Send a message once it resets to carry on.",
  );
  expect(failureNotice(chatGpt("AuthenticationError"), 42, origin, now)).toEqual({
    chat_id: 42,
    text: "⚠️ Lumkin isn't signed in to your ChatGPT plan any more. Sign in again on Lumkin's page, then send a message to carry on.",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "Sign in again", url: origin }]] },
  });
});
