import { Case } from "@effect/ui/testing";

import { SetupPage } from "./setup-page.ts";

const props = { token: "token" };

// Each is at /__workbench/SetupPage/<key> while `pnpm workbench` runs.
export const SetupPageCases = Case.make(SetupPage, {
  ready: { props },
  creating: { props, model: { stage: "creating" } },
  done: { props, model: { stage: "done" } },
  unusable: { props, model: { stage: "unusable" } },
  refused: { props, model: { stage: "refused" } },
  cancelled: { props, model: { stage: "cancelled" } },
});
