import { Case } from "@effect/ui/testing";

import { ConnectAppPage } from "./connect-app-page.ts";

const props = { challenge: "c".repeat(43), state: "s".repeat(43) };
const approval = { code: "code", expiresAt: Date.UTC(2100, 0) };

export const ConnectAppPageCases = Case.make(ConnectAppPage, {
  ready: { props },
  approving: { props, model: { stage: "approving", approval: null } },
  done: { props, model: { stage: "done", approval } },
  refused: { props, model: { stage: "refused", approval: null } },
  cancelled: { props, model: { stage: "cancelled", approval: null } },
  failed: { props, model: { stage: "failed", approval: null } },
  lapsed: { props, model: { stage: "lapsed", approval: null } },
  declined: { props, model: { stage: "declined", approval: null } },
  unusable: { props: { challenge: "", state: "" } },
});
