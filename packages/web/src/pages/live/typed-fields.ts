import type { Field, Typing } from "@lumkin/api/live.ts";

import type { Camera } from "./camera.ts";

type Written = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const kinds = new Set([
  "date",
  "datetime-local",
  "email",
  "month",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "time",
  "url",
  "week",
]);
const pickers = ["date", "datetime-local", "month", "select", "time", "week"];
const alsoKeys = new Set(["ArrowDown", "ArrowUp", "Escape", "Tab"]);
const untilTheirsCounts = 1500;
const untilItMayMove = 800;
const afterComposing = 80;

export const isWritten = (target: EventTarget | null): target is Written =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement;

export const opensHere = (target: EventTarget | null) =>
  isWritten(target) && (target instanceof HTMLSelectElement || pickers.includes(target.type));

const fill = (list: HTMLSelectElement, { choices, value }: Field) => {
  list.replaceChildren(
    ...(choices ?? []).map(({ label, isOff }, index) => {
      const option = new Option(label, String(index));

      option.disabled = isOff;

      return option;
    }),
  );
  list.value = value ?? "";
};

const typed = (value: string) => value.replaceAll("\u2006", "");

export const typedFields = (
  form: HTMLElement,
  tell: (message: Typing) => void,
  changed: (field: string | null) => void,
) => {
  const inputs = new Map<string, { readonly input: Written; writtenAt: number }>();
  let fields: ReadonlyArray<Field> = [];
  let focusedThere: string | undefined;
  let choseAt = -Infinity;

  const focused = () => [...inputs].find(([, { input }]) => input === document.activeElement)?.[0];
  const focus = (id: string) => inputs.get(id)?.input.focus({ preventScroll: true });

  const make = (field: Field): Written => {
    const input = document.createElement(
      field.kind === "textarea" || field.kind === "select" ? field.kind : "input",
    );
    const isList = input instanceof HTMLSelectElement;
    let isComposing = false;
    let composedAt = -Infinity;
    const write = () => {
      const made = inputs.get(field.id);

      if (made !== undefined) {
        made.writtenAt = performance.now();
      }
      tell({ type: "write", field: field.id, text: typed(input.value) });
    };

    if (input instanceof HTMLInputElement) {
      input.type = kinds.has(field.kind) ? field.kind : "text";
    }
    input.name = field.name === "" ? field.id : field.name;
    input.setAttribute("aria-label", field.label);
    input.setAttribute("autocomplete", field.autocomplete === "" ? "off" : field.autocomplete);
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    input.spellcheck = false;
    input.enterKeyHint = field.kind === "textarea" ? "enter" : "go";
    input.inputMode = field.inputMode;
    if (isList) {
      fill(input, field);
    } else {
      if (field.longest !== null) {
        input.maxLength = field.longest;
      }
      input.value = field.value ?? "";
    }
    input.addEventListener("focus", () => {
      choseAt = performance.now();
      tell({ type: "focus", field: field.id });
      changed(field.id);
    });
    input.addEventListener("blur", () => requestAnimationFrame(() => changed(focused() ?? null)));
    input.addEventListener("input", write);
    input.addEventListener("compositionstart", () => {
      isComposing = true;
    });
    input.addEventListener("compositionend", () => {
      isComposing = false;
      composedAt = performance.now();
    });
    const pressed = (event: KeyboardEvent) => {
      const isEnter = event.key === "Enter" && field.kind !== "textarea" && !isList;
      const isPassedOn = opensHere(input)
        ? event.key === "Tab"
        : field.kind !== "textarea" && alsoKeys.has(event.key);
      const isChoosing =
        event.isComposing || isComposing || performance.now() - composedAt < afterComposing;

      if (isChoosing || !(isEnter || isPassedOn)) {
        return;
      }
      event.preventDefault();
      if (isEnter) {
        write();
      }
      tell({ type: "key", key: event.shiftKey ? `Shift+${event.key}` : event.key });
    };

    input.onkeydown = pressed;

    return input;
  };

  const follow = () => {
    const next = fields.find(({ isFocused }) => isFocused)?.id;
    const now = focused();
    const isMoved = next !== focusedThere;

    focusedThere = next;
    if (
      isMoved &&
      next !== undefined &&
      now !== undefined &&
      now !== next &&
      performance.now() - choseAt > untilItMayMove
    ) {
      focus(next);
    }
  };

  const agree = (field: Field) => {
    const { id, value, choices, isEmpty } = field;
    const made = inputs.get(id);

    if (made === undefined || performance.now() - made.writtenAt < untilTheirsCounts) {
      return;
    }
    const { input } = made;

    if (
      input instanceof HTMLSelectElement &&
      input !== document.activeElement &&
      [...input.options].map(({ label }) => label).join("\n") !==
        choices?.map(({ label }) => label).join("\n")
    ) {
      return fill(input, field);
    }
    if (value !== null && input !== document.activeElement && input.value !== value) {
      input.value = value;
    }
    if (isEmpty && input.value !== "") {
      input.value = "";
    }
  };

  return {
    focused,
    show: (found: ReadonlyArray<Field>) => {
      const was = focused();
      const ids = new Set(found.map(({ id }) => id));

      fields = found;
      for (const field of found) {
        if (!inputs.has(field.id)) {
          const input = make(field);

          inputs.set(field.id, { input, writtenAt: -Infinity });
          form.append(input);
        }
      }
      const next = found.find(({ isFocused }) => isFocused);

      if (was !== undefined && !ids.has(was) && next !== undefined) {
        focus(next.id);
      }
      follow();
      for (const [id, { input }] of inputs) {
        if (!ids.has(id)) {
          input.remove();
          inputs.delete(id);
        }
      }
      found.forEach(agree);
    },
    place: ({ scale, x, y }: Camera) => {
      for (const field of fields) {
        const input = inputs.get(field.id)?.input;

        if (input !== undefined) {
          input.style.translate = `${x + field.x * scale}px ${y + field.y * scale}px`;
          input.style.width = `${field.width * scale}px`;
          input.style.height = `${field.height * scale}px`;
        }
      }
    },
    typingAbove: () => {
      const id = focused();
      const field = fields.find((each) => each.id === id && !pickers.includes(each.kind));

      return field === undefined ? null : field.y + field.height;
    },
  };
};
