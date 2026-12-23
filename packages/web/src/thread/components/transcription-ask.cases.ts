import { Case } from "@effect/ui/testing";

import { TranscriptionAskNoDeps } from "./transcription-ask.ts";

const props = {
  thread: "main" as const,
  id: "ask-call-audio",
  toolCallId: "call-audio",
  start: "local",
} as const;
const local = {
  step: "local",
  local: { state: "absent" },
  accountId: "",
  token: "",
  connecting: false,
  declining: false,
  failure: null,
} as const;
const download = { received: 138_000_000, total: 335_969_280 };
const cloudflare = { ...local, step: "cloudflare" } as const;
const pasted = {
  ...cloudflare,
  accountId: "4f1c09b2e4a87d3355c0e1f7a9b4d220",
  token: "example-token-for-the-picture",
};

export const TranscriptionAskCases = Case.make(TranscriptionAskNoDeps, {
  "1-offered": { props, model: local },
  "2-downloading": { props, model: { ...local, local: { state: "downloading", download } } },
  "2-download-stopped": { props, model: { ...local, local: { state: "failed" } } },
  "3-ready": { props, model: { ...local, local: { state: "ready" } } },
  "4-on-the-server-already": { props, model: { ...local, local: { state: "unused" } } },
  "5-cloudflare": { props, model: cloudflare },
  "5-cloudflare-pasted": { props, model: pasted },
  "5-cloudflare-checking": { props, model: { ...pasted, connecting: true } },
  "5-cloudflare-refused": { props, model: { ...pasted, failure: "refused" } },
  "5-cloudflare-unavailable": { props, model: { ...pasted, failure: "unavailable" } },
  "6-server-too-small": { props, model: { ...cloudflare, local: null } },
  "didnt-go-through": { props, model: { ...local, failure: "failed" } },
  "didnt-answer": { props, model: { ...local, step: "unread", local: null } },
  "not-now": { props, model: { ...local, declining: true } },
});
