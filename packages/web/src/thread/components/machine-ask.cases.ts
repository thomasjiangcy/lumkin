import { Case } from "@effect/ui/testing";

import { MachineAskNoDeps } from "./machine-ask.ts";

const props = {
  id: "ask-call-machine",
  thread: "main" as const,
  toolCallId: "call-machine",
  origin: "https://lumkin.example.com",
};
const ready = {
  current: { code: "K7QF-2MXP-9TRD", expiresAt: 4102444800000 },
  getting: false,
  copying: "ready" as const,
  ranOut: false,
  declining: false,
  failed: false,
};

export const MachineAskCases = Case.make(MachineAskNoDeps, {
  ready: { props, model: ready },
  copied: { props, model: { ...ready, copying: "copied" } },
  "copy-refused": { props, model: { ...ready, copying: "refused" } },
  "ran-out": { props, model: { ...ready, ranOut: true } },
  failed: { props, model: { ...ready, current: null, failed: true } },
  "trying-again": { props, model: { ...ready, current: null, failed: true, getting: true } },
  declining: { props, model: { ...ready, declining: true } },
});
