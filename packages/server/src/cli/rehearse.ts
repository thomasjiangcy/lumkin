import { Effect } from "effect";

import { checkSandboxes } from "#environment/checking.ts";
import { giveWay } from "#programs.ts";
import { rehearseOn } from "#releases/rehearsal.ts";

export const rehearse = Effect.fnUntraced(function* (data: string) {
  yield* giveWay;
  yield* checkSandboxes(data);
  yield* rehearseOn(data);
});
