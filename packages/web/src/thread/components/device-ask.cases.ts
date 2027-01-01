import { Case } from "@effect/ui/testing";

import { DeviceAskNoDeps } from "./device-ask.ts";

const props = { id: "ask-call-device", thread: "main" as const, toolCallId: "call-device" };
const ready = {
  link: null,
  getting: false,
  copying: "ready" as const,
  declining: false,
  problem: null,
};
const link = {
  url: "https://lumkin.example.com/add-device#hV3qkP0sR8mYtW2xNcA7eLzB5uJdF9gQ1iKoT4vXnCw",
  expiresAt: 4102444800000,
};

export const DeviceAskCases = Case.make(DeviceAskNoDeps, {
  ready: { props, model: ready },
  "using-passkey": { props, model: { ...ready, getting: true } },
  code: { props, model: { ...ready, link } },
  copied: { props, model: { ...ready, link, copying: "copied" } },
  "copy-refused": { props, model: { ...ready, link, copying: "refused" } },
  "no-passkey": { props, model: { ...ready, problem: "no-passkey" } },
  refused: { props, model: { ...ready, problem: "refused" } },
  "ran-out": { props, model: { ...ready, problem: "ran-out" } },
  gone: { props, model: { ...ready, problem: "gone" } },
  failed: { props, model: { ...ready, problem: "failed" } },
  declining: { props, model: { ...ready, link, declining: true } },
});
