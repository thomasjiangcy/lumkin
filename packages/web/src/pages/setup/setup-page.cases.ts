import { Case } from "@effect/ui/testing";

import { SetupPage } from "./setup-page.ts";

const props = { token: "token", invited: false };
const guest = { token: "token", invited: true };

export const SetupPageCases = Case.make(SetupPage, {
  ready: { props },
  creating: { props, model: { stage: "creating" } },
  done: { props, model: { stage: "done" } },
  unusable: { props, model: { stage: "unusable" } },
  refused: { props, model: { stage: "refused" } },
  cancelled: { props, model: { stage: "cancelled" } },
  invited: { props: guest },
  "invited-done": { props: guest, model: { stage: "done" } },
  "invited-unusable": { props: guest, model: { stage: "unusable" } },
});
