import { Case } from "@effect/ui/testing";

import { NotificationsAskNoDeps } from "./notifications-ask.ts";

const props = {
  id: "ask-call-push",
  asked: { thread: "main", toolCallId: "call-push" },
} as const;
const empty = { connecting: false, connected: false, declining: false, failure: null };

export const NotificationsAskCases = Case.make(NotificationsAskNoDeps, {
  ready: { props, model: empty },
  connecting: { props, model: { ...empty, connecting: true } },
  "wrong-file": { props, model: { ...empty, failure: "wrong-file" } },
  refused: { props, model: { ...empty, failure: "refused" } },
  "no-phone": { props, model: { ...empty, failure: "no-phone" } },
  unavailable: { props, model: { ...empty, failure: "unavailable" } },
  failed: { props, model: { ...empty, failure: "failed" } },
  connected: { props, model: { ...empty, connected: true } },
  declining: { props, model: { ...empty, declining: true } },
});
