import { Case } from "@effect/ui/testing";

import { uuid } from "#workbench/uuid.ts";
import { NewSignInAskNoDeps } from "./new-sign-in-ask.ts";

const now = Date.UTC(2026, 11, 23, 7, 30);
const props = {
  id: uuid(1),
  device: { app: "chrome" as const, system: "windows" as const },
  signedInAt: now - 5 * 60_000,
  now,
  timeZone: "Asia/Singapore",
};
const model = { answering: null, failed: false };

export const NewSignInAskCases = Case.make(NewSignInAskNoDeps, {
  asked: { props, model },
  confirming: { props, model: { ...model, answering: "mine" } },
  "signing-out": { props, model: { ...model, answering: "not-mine" } },
  failed: { props, model: { ...model, failed: true } },
});
