import { Case } from "@effect/ui/testing";

import { BubblesPrototype, initialModel } from "./bubbles-prototype.ts";

type Model = typeof initialModel;
const model = (changes: Partial<Model>): Model => ({ ...initialModel, ...changes });

// Each is at /__workbench/BubblesPrototype/<key> while `pnpm workbench` runs.
export const BubblesPrototypeCases = Case.make(BubblesPrototype, {
  flame: { model: model({}) },
  plain: { model: model({ look: "plain" }) },
  "flame-working": { model: model({ tick: 1 }) },
  "plain-working": { model: model({ look: "plain", tick: 1 }) },
  "flame-answering": { model: model({ tick: 4 }) },
  "flame-hover": { model: model({ hovered: 101 }) },
  "flame-steps": { model: model({ showSteps: true }) },
  "flame-filled": { model: model({ yours: "filled" }) },
});
