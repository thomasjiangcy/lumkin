import { Command } from "@effect/ui";
import { Effect } from "effect";

export class OpenThread extends Command.Service<OpenThread>()("pages/OpenThread") {
  static readonly layer = this.toLayer(() => Effect.sync(() => location.replace("/")));
}
