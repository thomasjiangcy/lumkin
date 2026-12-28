import { Case } from "@effect/ui/testing";

import { InviteAskNoDeps } from "./invite-ask.ts";

const props = {
  id: "ask-call-invite",
  thread: "main" as const,
  toolCallId: "call-invite",
  name: "Ana",
};
const ready = {
  link: {
    url: "https://lumkin.example.com/invite#Yx2mK9vQhT4sLr8wNc3fZb7dPj5gRa1eUu6oWi0kMtE",
    expiresAt: 1_798_588_800_000,
  },
  getting: false,
  copying: "ready" as const,
  cancelling: false,
  failed: false,
};

export const InviteAskCases = Case.make(InviteAskNoDeps, {
  ready: { props, model: ready },
  copied: { props, model: { ...ready, copying: "copied" } },
  "copy-refused": { props, model: { ...ready, copying: "refused" } },
  failed: { props, model: { ...ready, link: null, failed: true } },
  "trying-again": { props, model: { ...ready, link: null, failed: true, getting: true } },
  cancelling: { props, model: { ...ready, cancelling: true } },
});
