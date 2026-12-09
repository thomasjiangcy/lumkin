import { Case } from "@effect/ui/testing";

import { initialModel, ThreadsPrototype } from "./threads-prototype.ts";

type Model = typeof initialModel;
const model = (changes: Partial<Model>): Model => ({ ...initialModel, ...changes });

const followedUp = { flights: 3, ryokans: 2, plan: 1 };
const followedUpSeen = { flights: 2, ryokans: 1, plan: 1 };
const answered = { flights: 5, ryokans: 2, plan: 0 };

// Each is at /__workbench/ThreadsPrototype/<key> while `pnpm workbench` runs.
export const ThreadsPrototypeCases = Case.make(ThreadsPrototype, {
  main: { model: model({}) },
  "main-working": {
    model: model({ upTo: followedUp, seen: followedUpSeen, working: ["flights", "plan"] }),
  },
  "main-working-new": {
    model: model({
      upTo: { flights: 0, ryokans: 0, plan: 0 },
      seen: { flights: 0, ryokans: 0, plan: 0 },
      working: ["flights", "ryokans"],
    }),
  },
  "main-unread": { model: model({ upTo: answered, seen: { flights: 2, ryokans: 0, plan: 0 } }) },
  "main-back-to-new": { model: model({ mainLater: "answered", mainDivider: true }) },
  "open-panel": { model: model({ open: "flights" }) },
  "open-unread": {
    model: model({
      open: "flights",
      upTo: answered,
      seen: { flights: 3, ryokans: 1, plan: 0 },
      divider: 2,
    }),
  },
  "open-working": {
    model: model({ open: "flights", upTo: followedUp, seen: followedUpSeen, working: ["flights"] }),
  },
  "reply-on-lumkin": { model: model({ hovered: true }) },
  "reply-on-lumkin-phone": { model: model({ sheet: true }) },
  "new-thread": { model: model({ open: "plan" }) },
  "replying-in-thread": {
    model: model({
      open: "flights",
      upTo: followedUp,
      seen: followedUpSeen,
      working: ["flights"],
      mainLater: "working",
    }),
  },
  "open-main-unread": {
    model: model({ open: "flights", mainLater: "answered", mainSeen: false }),
  },
});
