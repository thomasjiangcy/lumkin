import { Effect } from "effect";

import { AskOwner, makeTool, noArguments } from "./tool.ts";

export const addMachine = makeTool({
  name: "machines__add",
  description:
    "Asks the owner to add one of their own Linux computers with a card in the thread. The card has a command for them to run on that computer, and you're told its name once it has joined. Macs can't be added yet. For now a machine only stays connected: you can't run commands, read files or see how it's doing on it.",
  parameters: noArguments,
  replay: "safe",
  run: () => Effect.fail(new AskOwner({ asking: { kind: "machine" } })),
});
