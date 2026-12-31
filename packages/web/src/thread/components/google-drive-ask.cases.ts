import { Case } from "@effect/ui/testing";

import { GoogleDriveAskNoDeps } from "./google-drive-ask.ts";

const props = {
  id: "ask-call-drive",
  thread: "main" as const,
  toolCallId: "call-drive",
  page: "https://console.cloud.google.com/flows/enableapi?apiid=drive.googleapis.com",
  neededBy: null,
};
const model = { opened: false, declining: false, failed: false };

export const GoogleDriveAskCases = Case.make(GoogleDriveAskNoDeps, {
  asked: { props, model },
  "needed-by-someone-else": { props: { ...props, neededBy: "Ben" }, model },
  opened: { props, model: { ...model, opened: true } },
  failed: { props, model: { ...model, failed: true } },
});
