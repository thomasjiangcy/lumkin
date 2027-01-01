import { Case } from "@effect/ui/testing";

import { AddDevicePage } from "./add-device-page.ts";

const props = { code: "code" };

export const AddDevicePageCases = Case.make(AddDevicePage, {
  ready: { props },
  creating: { props, model: { stage: "creating" } },
  done: { props, model: { stage: "done" } },
  unusable: { props, model: { stage: "unusable" } },
  refused: { props, model: { stage: "refused" } },
  cancelled: { props, model: { stage: "cancelled" } },
  "has-passkey": { props, model: { stage: "has-passkey" } },
});
