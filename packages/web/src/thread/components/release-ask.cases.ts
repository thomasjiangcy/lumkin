import { Case } from "@effect/ui/testing";

import { ReleaseAskNoDeps } from "./release-ask.ts";

const props = {
  version: "0.29.0",
  running: "0.28.0",
  news: [
    "Hold the microphone to talk",
    "Read an email and change it before it's sent",
    "Lumkin offers to take over what you do often",
  ],
  step: "ready" as const,
};
const model = { answering: null, unsent: false };

export const ReleaseAskCases = Case.make(ReleaseAskNoDeps, {
  ready: { props, model },
  "without-news": { props: { ...props, news: [] }, model },
  answering: { props, model: { ...model, answering: "update" } },
  unsent: { props, model: { ...model, unsent: true } },
  failed: { props: { ...props, step: "failed" }, model },
});
