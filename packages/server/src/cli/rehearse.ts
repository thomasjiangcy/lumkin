import { Effect } from "effect";

import { checkSandboxes } from "#environment/checking.ts";
import { giveWay } from "#programs.ts";
import { rehearseOn } from "#releases/rehearsal.ts";
import { refusing } from "#releases/rehearsed.ts";
import { CantOpen } from "#sealed/system.ts";

export const rehearse = Effect.fnUntraced(function* (data: string) {
  yield* giveWay;
  yield* checkSandboxes(data).pipe(
    refusing((error) => ({ reason: error instanceof CantOpen ? "sandboxes" : "download" })),
  );
  yield* rehearseOn(data);
});
