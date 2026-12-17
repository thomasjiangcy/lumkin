import { Case } from "@effect/ui/testing";

import { SearchAskNoDeps } from "./search-ask.ts";

const props = {
  id: "ask-call-search",
  thread: "main" as const,
  toolCallIds: ["call-search"],
  ranOut: false,
};
const fresh = {
  keying: false,
  signingIn: false,
  key: "",
  allowing: false,
  connecting: false,
  declining: false,
  failure: null,
};
const typed = { ...fresh, keying: true, key: "pk_live_8f2c" };

export const SearchAskCases = Case.make(SearchAskNoDeps, {
  "1-ask": { props },
  "1-starting": { props, model: { ...fresh, allowing: true } },
  "1-failed": { props, model: { ...fresh, failure: "failed" } },
  "1-not-now": { props, model: { ...fresh, declining: true } },
  "1-signing-in": { props, model: { ...fresh, signingIn: true } },
  "2-ran-out": { props: { ...props, ranOut: true } },
  "2-signing-in": { props: { ...props, ranOut: true }, model: { ...fresh, signingIn: true } },
  "3-key": { props, model: { ...fresh, keying: true } },
  "3-typed": { props, model: typed },
  "3-connecting": { props, model: { ...typed, connecting: true } },
  "3-refused": { props, model: { ...typed, failure: "refused" } },
  "3-unavailable": { props, model: { ...typed, failure: "unavailable" } },
});
