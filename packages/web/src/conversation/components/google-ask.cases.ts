import { Case } from "@effect/ui/testing";

import { GoogleAskNoDeps } from "./google-ask.ts";

const props = {
  id: "ask-call-gmail",
  toolCallIds: ["call-gmail"],
  reason: "gmail" as const,
  clientSaved: false,
  account: null,
  returnAddress: "https://lumkin.exe.xyz/connections/google/finish",
};
const fresh = {
  step: "setup" as const,
  clientId: "",
  secret: "",
  saving: false,
  signingIn: false,
  declining: false,
  flag: null,
  connected: null,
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
  "1-setup-for-calendar": { props: { ...props, reason: "calendar" } },
  "2-pasted": { props, model: pasted },
  "2-not-a-client-id": { props, model: { ...pasted, clientId: "lumkin", flag: "notClientId" } },
  "2-saving": { props, model: { ...pasted, saving: true } },
  "3-sign-in": { props, model: signIn },
  "4-signing-in": { props, model: { ...signIn, signingIn: true } },
  "4-unfinished": { props, model: { ...signIn, flag: "unfinished" } },
  "5-connected": { props, model: { ...signIn, connected: "you@gmail.com" } },
  "another-account": {
    props: { ...saved, id: "ask-another", toolCallIds: [], reason: "another" },
    model: { ...fresh, step: "signIn" },
  },
  "another-account-connected": {
    props: { ...saved, id: "ask-another", toolCallIds: [], reason: "another" },
    model: { ...fresh, step: "signIn", connected: "you@work.com" },
  },
  "sign-in-again": {
    props: { ...saved, account: "you@gmail.com" },
    model: { ...fresh, step: "signIn" },
  },
  "not-now": { props, model: { ...pasted, declining: true } },
});
