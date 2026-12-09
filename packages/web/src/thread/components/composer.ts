import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Queue, Stream } from "effect";

import { Arrow } from "#components/icons.ts";
import { type Attached, AttachedFile } from "./attachments.ts";

// Something to send, and nothing still on its way up or turned down.
export const canSend = (draft: string, attached: ReadonlyArray<Attached>) =>
  (draft.trim() !== "" || attached.length > 0) &&
  attached.every((file) => file.hash !== null && file.failure === null);

/** Files pasted into the message box. A paste of only text goes into the box as usual. */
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

/** What the page hears from the message box. */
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

/** Shown while the latest is out of view, above the message box. */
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

/** The message box. It grows with what's written in it, up to a few lines. */
export const Composer = <M>(
  h: Html.H<M>,
  draft: string,
  attached: ReadonlyArray<Attached>,
  enterSends: boolean,
  notice: string | null,
  atLatest: boolean,
  // Lumkin is working and nothing is written, so the button stops it rather than sends.
  stops: boolean,
  offline: boolean,
  // No model is connected yet, so nothing can be written or sent.
  closed: boolean,
  // What the box is for, as it says when empty.
  label: string,
  on: ComposerMessages<M>,
) =>
  h.div.class("dock").children(
    Jump(h, !atLatest, on.jump),
    notice !== null && h.p.class("notice").attr("role", "alert").children(notice),
    h.p
      .class("status")
      .attr("role", "status")
      .children(offline && "Reconnecting"),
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
        // The hidden copy of the text sizes the box, since a textarea doesn't grow by itself.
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
        // One button, in the same place: Send, or Stop while Lumkin works and nothing is written.
        h.button
          .class("button", "primary", "send", stops && "stops")
          .attrs({ type: stops ? "button" : "submit", "aria-label": stops ? "Stop" : "Send" })
          .disabled(!stops && (closed || !canSend(draft, attached)))
          .on("click", () => (stops ? on.stop : undefined))
          .children(Arrow(h, up), Square(h)),
      ),
  );
