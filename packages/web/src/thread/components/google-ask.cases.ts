import { Case } from "@effect/ui/testing";

import { GoogleAskNoDeps } from "./google-ask.ts";

const props = {
  thread: "main" as const,
  id: "ask-call-gmail",
  toolCallIds: ["call-gmail"],
  clientSaved: false,
  adding: false,
  account: null,
  returnAddress: "https://lumkin.exe.xyz/connections/google/finish",
};
const fresh = {
  step: "setup" as const,
  clientId: "",
  secret: "",
  saving: false,
  copied: false,
  signingIn: false,
  declining: false,
  flag: null,
};
const pasted = {
  ...fresh,
  clientId: "81234567890-k2j4h5g6f7d8s9a0.apps.googleusercontent.com",
  secret: "GOCSPX-4fT9xQ2vL8mN1pR7sK3",
};
const signIn = { ...pasted, step: "signIn" as const };
const saved = { ...props, clientSaved: true };

// Each is at /__workbench/GoogleAsk/<key> while `pnpm workbench` runs.
export const GoogleAskCases = Case.make(GoogleAskNoDeps, {
  "1-setup": { props },
  "2-pasted": { props, model: pasted },
  "2-not-a-client-id": { props, model: { ...pasted, clientId: "lumkin", flag: "notClientId" } },
  "2-saving": { props, model: { ...pasted, saving: true } },
  "2-failed": { props, model: { ...pasted, flag: "failed" } },
  "3-sign-in": { props, model: signIn },
  "4-signing-in": { props, model: { ...signIn, signingIn: true } },
  copied: { props, model: { ...fresh, copied: true } },
  "another-account": {
    props: { ...saved, id: "ask-call-add", toolCallIds: ["call-add"], adding: true },
    model: { ...fresh, step: "signIn" },
  },
  "sign-in-again": {
    props: { ...saved, account: "you@gmail.com" },
    model: { ...fresh, step: "signIn" },
  },
  "not-now": { props, model: { ...pasted, declining: true } },
});
