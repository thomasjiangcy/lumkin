import { Case } from "@effect/ui/testing";

import { SearchAskNoDeps } from "./search-ask.ts";

const props = { id: "ask-call-search", thread: "main" as const, toolCallIds: ["call-search"] };
const typed = { key: "pk_live_8f2c", connecting: false, declining: false, failure: null };

// Each is at /__workbench/SearchAsk/<key> while `pnpm workbench` runs. The card in its place under a
// search is the page's search-ask case.
export const SearchAskCases = Case.make(SearchAskNoDeps, {
  ready: { props },
  typed: { props, model: typed },
  connecting: { props, model: { ...typed, connecting: true } },
  refused: { props, model: { ...typed, failure: "refused" } },
  unavailable: { props, model: { ...typed, failure: "unavailable" } },
  failed: { props, model: { ...typed, failure: "failed" } },
  declining: { props, model: { ...typed, key: "", declining: true } },
});
