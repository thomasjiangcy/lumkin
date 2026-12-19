import { Case } from "@effect/ui/testing";

import { SwitchAskNoDeps } from "./switch-ask.ts";

const props = {
  id: "ask-call-switch",
  thread: "main" as const,
  toolCallIds: ["call-switch"],
  to: { provider: "openai_api" as const, name: null },
};

const model = { switching: false, switched: false, declining: false, failed: false };

export const SwitchAskCases = Case.make(SwitchAskNoDeps, {
  provider: { props, model },
  name: { props: { ...props, to: { provider: "claude_plan", name: "claude-sonnet-5-5" } }, model },
  switching: { props, model: { ...model, switching: true } },
  failed: { props, model: { ...model, failed: true } },
  switched: { props, model: { ...model, switched: true } },
});
