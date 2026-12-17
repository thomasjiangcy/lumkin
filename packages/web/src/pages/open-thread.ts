import { Command } from "@effect/ui";
import { Effect } from "effect";

export class OpenThread extends Command.Service<OpenThread>()("pages/OpenThread") {
  static readonly layerTo = (path: string) =>
    this.toLayer(() => Effect.sync(() => location.replace(path)));

  static readonly layer = this.layerTo("/");
}
