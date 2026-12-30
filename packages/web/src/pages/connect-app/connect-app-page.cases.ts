import { Case } from "@effect/ui/testing";

import { ConnectAppPage } from "./connect-app-page.ts";

const props = { challenge: "c".repeat(43), state: "s".repeat(43) };
const code = "code";

export const ConnectAppPageCases = Case.make(ConnectAppPage, {
  ready: { props },
  approving: { props, model: { stage: "approving", code: "" } },
  done: { props, model: { stage: "done", code } },
  refused: { props, model: { stage: "refused", code: "" } },
  cancelled: { props, model: { stage: "cancelled", code: "" } },
  declined: { props, model: { stage: "declined", code: "" } },
  unusable: { props: { challenge: "", state: "" } },
});
