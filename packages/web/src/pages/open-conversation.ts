import { Command } from "@effect/ui";
import { Effect } from "effect";

/** Goes to the conversation, in place of this page, so that going back doesn't return to it. */
export class OpenConversation extends Command.Service<OpenConversation>()(
  "pages/OpenConversation",
) {
  static readonly layer = this.toLayer(() => Effect.sync(() => location.replace("/")));
}
