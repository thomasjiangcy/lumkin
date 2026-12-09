import { Command } from "@effect/ui";
import { Effect } from "effect";

/** Goes to the thread, in place of this page, so that going back doesn't return to it. */
export class OpenThread extends Command.Service<OpenThread>()("pages/OpenThread") {
  static readonly layer = this.toLayer(() => Effect.sync(() => location.replace("/")));
}
