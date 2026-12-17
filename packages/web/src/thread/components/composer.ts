import { Mount, type View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Queue, Stream } from "effect";

import { Arrow } from "#components/icons.ts";
import { type Attached, AttachedFile } from "./attachments.ts";

export const canSend = (draft: string, attached: ReadonlyArray<Attached>) =>
  (draft.trim() !== "" || attached.length > 0) &&
  attached.every((file) => file.hash !== null && file.failure === null);

export const PastedFiles = Mount.makeStream("PastedFiles", {}, (box: HTMLElement) =>
  Stream.callback<ReadonlyArray<File>>(
    Effect.fnUntraced(function* (queue) {
      const pasted = (event: ClipboardEvent) => {
        const files = [...(event.clipboardData?.files ?? [])];

        if (files.length > 0) {
          event.preventDefault();
          Queue.offerUnsafe(queue, files);
        }
      };

      box.addEventListener("paste", pasted);
      yield* Effect.addFinalizer(() => Effect.sync(() => box.removeEventListener("paste", pasted)));
    }),
  ),
);

export interface ComposerMessages<M> {
  readonly typed: (text: string) => M;
  readonly picked: (files: ReadonlyArray<File>) => M;
  readonly removed: (key: string) => M;
  readonly send: M;
  readonly stop: M;
  readonly jump: M;
}

const Square = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", "aria-hidden": "true" })
    .children(
      h.rect.attrs({ x: "4", y: "4", width: "8", height: "8", rx: "1.5", fill: "currentColor" }),
    );

const up = "M8 13V3.5M3.5 7.5 8 3l4.5 4.5";
const down = "M8 3v9.5M3.5 8.5 8 13l4.5-4.5";

const Jump = <M>(h: Html.H<M>, shown: boolean, jumped: M) =>
  h.button
    .class("button", "jump", shown && "shown")
    .attrs({ type: "button", "aria-label": "Jump to latest", inert: shown ? undefined : "" })
    .on("click", jumped)
    .children(Arrow(h, down));

const Plus = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ width: "18", height: "18", viewBox: "0 0 18 18", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M9 3.5v11M3.5 9h11",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
      }),
    );

export const Composer = <M, R = never>(
  h: Html.H<M>,
  draft: string,
  attached: ReadonlyArray<Attached>,
  enterSends: boolean,
  notice: string | null,
  atLatest: boolean,
  stops: boolean,
  offline: boolean,
  closed: boolean,
  label: string,
  on: ComposerMessages<M>,
  above?: View.Content<M, R>,
) =>
  h.div.class("dock").children(
    Jump(h, !atLatest, on.jump),
    notice !== null && h.p.class("notice").attr("role", "alert").children(notice),
    h.p
      .class("status")
      .attr("role", "status")
      .children(offline && "Reconnecting"),
    above,
    h.form
      .class("composer", "paper")
      .on("submit", on.send)
      .children(
        attached.length > 0 &&
          h.div
            .class("attachments")
            .children(attached.map((file) => AttachedFile(h, file, on.removed))),
        h.label
          .class("button", "quiet", "attach")
          .attr("title", "Attach files")
          .children(
            Plus(h),
            h.input
              .class("hidden-input")
              .attrs({ type: "file", multiple: "", "aria-label": "Attach files" })
              .value("")
              .disabled(closed)
              .on("change", ({ files }) => (files.length > 0 ? on.picked(files) : undefined)),
          ),
        h.div
          .class("grows")
          .attr("data-text", `${draft} `)
          .children(
            h.textarea
              .attrs({
                rows: "1",
                placeholder: closed ? "Connect a provider to start" : label,
                "aria-label": label,
                autocomplete: "off",
              })
              .value(draft)
              .disabled(closed)
              .onMount(PastedFiles().pipe(Mount.map(on.picked)))
              .on("input", ({ value }) => on.typed(value))
              .on(
                "keydown",
                ({ key, shift, composing }) =>
                  enterSends && key === "Enter" && !shift && !composing ? on.send : undefined,
                { preventDefault: true },
              ),
          ),
        h.button
          .class("button", "primary", "send", stops && "stops")
          .attrs({ type: stops ? "button" : "submit", "aria-label": stops ? "Stop" : "Send" })
          .disabled(!stops && (closed || !canSend(draft, attached)))
          .on("click", () => (stops ? on.stop : undefined))
          .children(Arrow(h, up), Square(h)),
      ),
  );
