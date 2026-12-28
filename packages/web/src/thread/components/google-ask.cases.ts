import { Case } from "@effect/ui/testing";

import { GoogleAskNoDeps } from "./google-ask.ts";

const props = {
  thread: "main" as const,
  id: "ask-call-gmail",
  toolCallId: "call-gmail",
  account: null,
  returnAddress: "https://lumkin.exe.xyz/connections/google/finish",
};
const fresh = {
  step: "setup" as const,
  clientSaved: false,
  canSetUp: true,
  adding: false,
  clientId: "",
  secret: "",
  saving: false,
  copying: { home: "ready", privacy: "ready", return: "ready" } as const,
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
const saved = { ...fresh, step: "signIn" as const, clientSaved: true };

export const GoogleAskCases = Case.make(GoogleAskNoDeps, {
  "0-unread": { props, model: { ...fresh, step: "unread" } },
  "0-retrying": { props, model: { ...fresh, step: "retrying" } },
  "1-setup": { props, model: fresh },
  "2-pasted": { props, model: pasted },
  "2-not-a-client-id": { props, model: { ...pasted, clientId: "lumkin", flag: "notClientId" } },
  "2-saving": { props, model: { ...pasted, saving: true } },
  "2-failed": { props, model: { ...pasted, flag: "failed" } },
  "3-sign-in": { props, model: signIn },
  "4-signing-in": { props, model: { ...signIn, signingIn: true } },
  copied: { props, model: { ...fresh, copying: { ...fresh.copying, privacy: "copied" } } },
  "copy-refused": {
    props,
    model: { ...pasted, copying: { ...fresh.copying, return: "refused" } },
  },
  "another-account": {
    props: { ...props, id: "ask-call-add", toolCallId: "call-add" },
    model: { ...saved, adding: true },
  },
  "sign-in-again": {
    props: { ...props, account: "you@gmail.com" },
    model: saved,
  },
  invited: { props, model: { ...saved, canSetUp: false } },
  "invited-signing-in": { props, model: { ...saved, canSetUp: false, signingIn: true } },
  "not-now": { props, model: { ...pasted, declining: true } },
});
