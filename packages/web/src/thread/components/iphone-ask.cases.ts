import { Case } from "@effect/ui/testing";

import { IPhoneAskNoDeps } from "./iphone-ask.ts";

const props = { id: "ask-call-iphone", thread: "main" as const, toolCallId: "call-iphone" };
const ready = { link: null, getting: false, copied: false, declining: false, problem: null };
const link = {
  url: "https://lumkin.example.com/#hV3qkP0sR8mYtW2xNcA7eLzB5uJdF9gQ1iKoT4vXnCw",
  expiresAt: 4102444800000,
};

export const IPhoneAskCases = Case.make(IPhoneAskNoDeps, {
  ready: { props, model: ready },
  "using-passkey": { props, model: { ...ready, getting: true } },
  code: { props, model: { ...ready, link } },
  copied: { props, model: { ...ready, link, copied: true } },
  "no-passkey": { props, model: { ...ready, problem: "no-passkey" } },
  refused: { props, model: { ...ready, problem: "refused" } },
  "ran-out": { props, model: { ...ready, problem: "ran-out" } },
  gone: { props, model: { ...ready, problem: "gone" } },
  failed: { props, model: { ...ready, problem: "failed" } },
  declining: { props, model: { ...ready, link, declining: true } },
});
