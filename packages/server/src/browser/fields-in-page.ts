import type { Field } from "@lumkin/api/live.ts";

export type InPage = {
  readonly fields: () => ReadonlyArray<Field>;
  readonly element: (id: string) => object | undefined;
  readonly focus: (id: string) => string;
  readonly secrets: () => ReadonlyArray<string>;
};

export const inPage = `(() => {
  const written = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
  const notWritten = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "select-multiple", "submit"]);
  const secret = /password|one-time-code|cc-(number|csc|exp)/;
  const first = Math.random().toString(36).slice(2);
  const ids = new WeakMap();
  const elements = new Map();
  const secrets = new WeakSet();

  const roots = (root) => [
    root,
    ...[...root.querySelectorAll("*")].flatMap((each) => each.shadowRoot ? roots(each.shadowRoot) : []),
  ];
  const all = () => roots(document)
    .flatMap((root) => [...root.querySelectorAll(written)])
    .filter((each) => !notWritten.has(each.type) && !each.disabled && !each.readOnly && !(isList(each) && each.size > 1));
  const isList = (each) => each.type === "select-one";
  const valueOf = (each) => isList(each) ? String(each.selectedIndex) : each.isContentEditable ? each.innerText.replace(/\\n$/, "") : each.value;
  const isSecret = (each) => {
    if (isList(each)) {
      return false;
    }
    if (each.type === "password" || secret.test(each.autocomplete ?? "")) {
      secrets.add(each);
    }
    return secrets.has(each);
  };
  const idOf = (each) => {
    if (!ids.has(each)) {
      const id = first + "-" + (elements.size + 1);
      ids.set(each, id);
      elements.set(id, each);
    }
    return ids.get(each);
  };
  const isOnTop = (each, box) => {
    const middle = (from, to, edge) => (Math.max(0, from) + Math.min(edge, to)) / 2;
    const top = each.getRootNode().elementFromPoint(
      middle(box.left, box.right, innerWidth),
      middle(box.top, box.bottom, innerHeight),
    );
    return top !== null && (each.contains(top) || top.closest("label")?.control === each);
  };

  return {
    fields: () => all().flatMap((each) => {
      const box = each.getBoundingClientRect();
      const isSeen = box.width >= 8 && box.height >= 8 && box.right > 0 && box.bottom > 0 &&
        box.left < innerWidth && box.top < innerHeight && each.checkVisibility({ visibilityProperty: true });
      const hides = isSecret(each);

      if (!isSeen || !isOnTop(each, box)) {
        return [];
      }
      const value = valueOf(each);

      return [{
        id: idOf(each),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        kind: isList(each) ? "select" : each.isContentEditable ? "textarea" : each.type,
        name: each.name ?? "",
        label: (each.getAttribute("aria-label") ?? each.labels?.[0]?.textContent ?? each.placeholder ?? "").trim(),
        autocomplete: each.autocomplete ?? "",
        inputMode: each.inputMode ?? "",
        longest: each.maxLength > 0 ? each.maxLength : null,
        choices: isList(each)
          ? [...each.options].map((option) => ({
              label: option.label,
              isOff: option.disabled || option.parentElement.disabled === true,
            }))
          : null,
        value: hides ? null : value,
        isEmpty: value === "",
        isFocused: each.getRootNode().activeElement === each,
      }];
    }),
    element: (id) => elements.get(id),
    focus: (id) => {
      const each = elements.get(id);
      if (each.getRootNode().activeElement !== each) {
        each.focus();
      }
      return valueOf(each);
    },
    secrets: () => all().filter(isSecret).map(valueOf).filter((value) => value !== ""),
  };
})()`;
