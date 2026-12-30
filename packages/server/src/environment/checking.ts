import { join } from "node:path";

import { Console, Effect } from "effect";

import { dataDirectory } from "#data-directory.ts";
import { checkCanSeal } from "#sealed/system.ts";
import { runtimeIn } from "#unpacked.ts";

export const checkSandboxes = (data: string) =>
  process.platform === "linux" ? checkCanSeal(join(runtimeIn(data), "sealed")) : Effect.void;

export const check = Effect.gen(function* () {
  yield* checkSandboxes(yield* dataDirectory);
  yield* Console.log("Sandboxes open on this server.");
});
