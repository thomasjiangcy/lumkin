import { ArrowDown, ArrowUp, Plus, Square } from "lucide";
import { Mount, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Stream } from "effect";

import { Icon } from "#components/icons.ts";
import { type Attached, AttachedFile } from "./attachments.ts";
import { words } from "#words.ts";

export const writing = Html.ref("writing", "textarea");

export const canSend = (draft: string, attached: ReadonlyArray<Attached>) =>
  (draft.trim() !== "" || attached.length > 0) &&
  attached.every(({ upload }) => upload._tag === "Uploaded");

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

const Jump = <M>(h: Html.H<M>, shown: boolean, jumped: M) =>
  h.button
    .class("button", "jump", shown && "shown")
    .attrs({ type: "button", "aria-label": words.threadJump, inert: shown ? undefined : "" })
    .on("click", jumped)
    .children(Icon(h, ArrowDown));

export const Composer = <M, R = never>(
  h: Html.H<M>,
  draft: string,
  attached: ReadonlyArray<Attached>,
  enterSends: boolean,
  notice: string | null,
  atLatest: boolean,
  stops: boolean,
  status: View.Children<M, never>[number],
  closed: boolean,
  label: string,
  on: ComposerMessages<M>,
  above?: View.Content<M, R>,
) =>
  h.div.class("dock").children(
    Jump(h, !atLatest, on.jump),
    notice !== null && h.p.class("notice").attr("role", "alert").children(notice),
    h.p.class("status").attr("role", "status").children(status),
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
          .attr("title", words.filesAttach)
          .children(
            Icon(h, Plus),
            h.input
              .class("hidden-input")
              .attrs({ type: "file", multiple: "", "aria-label": words.filesAttach })
              .value("")
              .disabled(closed)
              .on("change", ({ files }) => (files.length > 0 ? on.picked(files) : undefined)),
          ),
        h.div
          .class("grows")
          .attr("data-text", `${draft} `)
          .children(
            h.textarea
              .ref(writing)
              .attrs({
                rows: "1",
                placeholder: closed ? words.threadConnectToStart : label,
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
          .attrs({
            type: stops ? "button" : "submit",
            "aria-label": stops ? words.buttonsStop : words.buttonsSend,
          })
          .disabled(!stops && (closed || !canSend(draft, attached)))
          .on("click", () => (stops ? on.stop : undefined))
          .children(Icon(h, ArrowUp), Icon(h, Square).class("filled")),
      ),
  );
