import { Case } from "@effect/ui/testing";

import { KernelAskNoDeps } from "./kernel-ask.ts";

const props = {
  id: "ask-call-browser",
  thread: "main" as const,
  toolCallId: "call-browser",
};
const fresh = { key: "", connecting: false, declining: false, failure: null };
const typed = { ...fresh, key: "sk_live_8f2c" };

export const KernelAskCases = Case.make(KernelAskNoDeps, {
  ask: { props, model: fresh },
  typed: { props, model: typed },
  connecting: { props, model: { ...typed, connecting: true } },
  refused: { props, model: { ...typed, failure: "refused" } },
  "one-project": { props, model: { ...typed, failure: "one-project" } },
  unavailable: { props, model: { ...typed, failure: "unavailable" } },
  "not-now": { props, model: { ...fresh, declining: true } },
});
