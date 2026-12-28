import { Check, Copy } from "lucide";
import { Command, Mount, type View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { Icon } from "#components/icons.ts";
import { words } from "#words.ts";
import { Lapses } from "./ask.ts";

export const Copied = Schema.Literals(["copied", "refused"]);

export const Copying = Schema.Literals(["ready", ...Copied.literals]);

export class CopyText extends Command.Service<CopyText>()("thread/CopyText", {
  args: { text: Schema.String },
  success: Copied,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ text }) =>
      Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
        Effect.match({
          onSuccess: () => "copied" as const,
          onFailure: () => "refused" as const,
        }),
      ),
    ),
  );
}

export const CopyLine = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly copying: typeof Copying.Type;
    readonly copy: M;
    readonly expiresAt: number;
    readonly lapsed: M;
  },
  ...text: View.Children<M, never>
) => {
  const { key, label, copying, copy, expiresAt, lapsed } = options;
  const lapses = Lapses({ expiresAt }).pipe(Mount.map(() => lapsed));

  if (copying === "refused") {
    return h.div
      .key(`${key}-text`)
      .class("command")
      .onMount(lapses)
      .children(h.code.children(...text));
  }
  const copied = copying === "copied";

  return h.button
    .key(key)
    .class("command")
    .attrs({ type: "button", "aria-label": copied ? words.buttonsCopied : label })
    .on("click", copy)
    .onMount(lapses)
    .children(
      h.code.children(...text),
      h.span.class("copy", copied && "copied").children(Icon(h, copied ? Check : Copy)),
    );
};
