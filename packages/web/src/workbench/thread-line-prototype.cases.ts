import { Case } from "@effect/ui/testing";

import { initialModel, ThreadLinePrototype } from "./thread-line-prototype.ts";

export const ThreadLinePrototypeCases = Case.make(ThreadLinePrototype, {
  options: { model: initialModel },
});
