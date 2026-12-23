import { Case } from "@effect/ui/testing";

import { TelegramLargeFilesAskNoDeps } from "./telegram-large-files-ask.ts";

const props = { id: "ask-call-files", thread: "main" as const, toolCallId: "call-files" };
const empty = {
  appId: "",
  appHash: "",
  connecting: false,
  connected: false,
  declining: false,
  failure: null,
};
const typed = { ...empty, appId: "2840917", appHash: "6f1c09b2e4a87d3355c0e1f7a9b4d220" };

export const TelegramLargeFilesAskCases = Case.make(TelegramLargeFilesAskNoDeps, {
  ready: { props, model: empty },
  typed: { props, model: typed },
  connecting: { props, model: { ...typed, connecting: true } },
  "key-refused": { props, model: { ...typed, failure: "key-refused" } },
  "bot-refused": { props, model: { ...typed, failure: "bot-refused" } },
  unavailable: { props, model: { ...typed, failure: "unavailable" } },
  failed: { props, model: { ...typed, failure: "failed" } },
  connected: { props, model: { ...empty, connected: true } },
  declining: { props, model: { ...empty, declining: true } },
});
