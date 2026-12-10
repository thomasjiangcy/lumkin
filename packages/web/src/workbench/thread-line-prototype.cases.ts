import { Case } from "@effect/ui/testing";

import { initialModel, ThreadLinePrototype } from "./thread-line-prototype.ts";

// At /__workbench/ThreadLinePrototype/options while `pnpm workbench` runs.
export const ThreadLinePrototypeCases = Case.make(ThreadLinePrototype, {
  options: { model: initialModel },
});
