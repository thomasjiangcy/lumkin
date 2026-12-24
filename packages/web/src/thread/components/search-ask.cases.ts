import { Case } from "@effect/ui/testing";

import { SearchAskNoDeps } from "./search-ask.ts";

const props = {
  id: "ask-call-search",
  thread: "main" as const,
  toolCallId: "call-search",
};
const fresh = {
  step: "offer" as const,
  signingIn: false,
  key: "",
  connecting: false,
  declining: false,
  failure: null,
};
const typed = { ...fresh, step: "key" as const, key: "pk_live_8f2c" };

export const SearchAskCases = Case.make(SearchAskNoDeps, {
  "1-ask": { props, model: fresh },
  "1-failed": { props, model: { ...fresh, failure: "failed" } },
  "1-not-now": { props, model: { ...fresh, declining: true } },
  "2-sign-in": { props, model: { ...fresh, step: "sign-in" } },
  "2-signing-in": { props, model: { ...fresh, step: "sign-in", signingIn: true } },
  "3-key": { props, model: { ...fresh, step: "key" } },
  "3-typed": { props, model: typed },
  "3-connecting": { props, model: { ...typed, connecting: true } },
  "3-refused": { props, model: { ...typed, failure: "refused" } },
  "3-unavailable": { props, model: { ...typed, failure: "unavailable" } },
});
