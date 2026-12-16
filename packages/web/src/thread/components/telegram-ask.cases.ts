import { Case } from "@effect/ui/testing";

import { TelegramAskNoDeps } from "./telegram-ask.ts";

const props = { id: "ask-call-telegram", thread: "main" as const, toolCallIds: ["call-telegram"] };
const typed = {
  token: "8412093317:AAHq2vXf9kLm3pR7sT1uW5yZ0bC4dE6gJ8",
  connecting: false,
  connected: false,
  declining: false,
  failure: null,
};

export const TelegramAskCases = Case.make(TelegramAskNoDeps, {
  ready: { props },
  typed: { props, model: typed },
  connecting: { props, model: { ...typed, connecting: true } },
  refused: { props, model: { ...typed, failure: "refused" } },
  unavailable: { props, model: { ...typed, failure: "unavailable" } },
  failed: { props, model: { ...typed, failure: "failed" } },
  connected: { props, model: { ...typed, token: "", connected: true } },
  declining: { props, model: { ...typed, token: "", declining: true } },
});
