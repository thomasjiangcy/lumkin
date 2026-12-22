import { Effect } from "effect";

import { AskOwner, makeTool, noArguments } from "./tool.ts";

export const addMachine = makeTool({
  name: "add_machine",
  description:
    "Asks the owner to add one of their own computers, a Mac or a Linux machine, with a card in the thread. The card has a command for them to run on that computer, and you're told its name once it has joined. For now a machine only stays connected: you can't run commands, read files or see how it's doing on it.",
  parameters: noArguments,
  replay: "safe",
  run: () => Effect.fail(new AskOwner({ asking: { kind: "machine" } })),
});
