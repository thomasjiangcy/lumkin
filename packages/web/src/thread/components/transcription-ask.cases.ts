import { Case } from "@effect/ui/testing";

import { TranscriptionAskNoDeps } from "./transcription-ask.ts";

const props = {
  thread: "main" as const,
  id: "ask-call-audio",
  toolCallId: "call-audio",
};
const fresh = { accountId: "", token: "", connecting: false, declining: false, failure: null };
const pasted = {
  ...fresh,
  accountId: "4f1c09b2e4a87d3355c0e1f7a9b4d220",
  token: "example-token-for-the-picture",
};

export const TranscriptionAskCases = Case.make(TranscriptionAskNoDeps, {
  "1-setup": { props, model: fresh },
  "2-pasted": { props, model: pasted },
  "3-checking": { props, model: { ...pasted, connecting: true } },
  "3-refused": { props, model: { ...pasted, failure: "refused" } },
  "3-unavailable": { props, model: { ...pasted, failure: "unavailable" } },
  "not-now": { props, model: { ...fresh, declining: true } },
});
