import { Case } from "@effect/ui/testing";

import { SignInPage } from "./sign-in-page.ts";

export const SignInPageCases = Case.make(SignInPage, {
  ready: {},
  "signing-in": { model: { stage: "signing-in" } },
  done: { model: { stage: "done" } },
  refused: { model: { stage: "refused" } },
  cancelled: { model: { stage: "cancelled" } },
});
