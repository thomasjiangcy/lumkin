import type { ComponentChildren } from "preact";
import { useId, useRef } from "preact/hooks";

import { go, messageOf } from "./bridge.ts";
import { useRoute } from "./data.ts";
import { Icon } from "./icon.tsx";
import { showUndo } from "./undo.tsx";

export const Tabs = ({
  items,
  label,
}: {
  items: ReadonlyArray<{ to: string; name: string; also?: RegExp }>;
  label?: string;
}) => {
  const path = useRoute();

  return (
    <nav class="tabs" aria-label={label}>
      {items.map(({ to, name, also }) => (
        <button
          type="button"
          key={to}
          aria-current={path === to || also?.test(path) === true ? "page" : undefined}
          onClick={() => go(to)}
        >
          {name}
        </button>
      ))}
    </nav>
  );
};

const isShown = (children: ComponentChildren) =>
  children !== undefined && children !== null && children !== false && children !== "";

export const Row = ({
  title,
  note,
  side,
  before,
  does,
  onOpen,
  ticked = false,
  onTick,
  class: more = "",
}: {
  title: ComponentChildren;
  note?: ComponentChildren;
  side?: ComponentChildren;
  before?: ComponentChildren;
  does?: ComponentChildren;
  onOpen?: () => void;
  ticked?: boolean;
  onTick?: (ticked: boolean) => unknown;
  class?: string;
}) => {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);

  const tick = async () => {
    try {
      await onTick?.(!ticked);
    } catch (error) {
      if (box.current !== null) {
        box.current.checked = ticked;
      }
      showUndo(messageOf(error));
    }
  };

  return (
    <li class={`row ${ticked ? "done " : ""}${more}`.trim()}>
      {onOpen !== undefined ? (
        <button type="button" class="row-open" aria-labelledby={id} onClick={onOpen} />
      ) : onTick !== undefined ? (
        <button type="button" class="row-open" tabIndex={-1} aria-hidden="true" onClick={tick} />
      ) : null}
      {onTick !== undefined ? (
        <input ref={box} type="checkbox" aria-labelledby={id} checked={ticked} onChange={tick} />
      ) : null}
      {before}
      <div class="row-main" id={id}>
        <span class="row-title">{title}</span>
        {isShown(note) ? <span class="meta">{note}</span> : null}
      </div>
      {isShown(side) ? <span class="row-side">{side}</span> : null}
      {isShown(does) ? <span class="row-does">{does}</span> : null}
      {onOpen !== undefined && !isShown(does) ? <Icon name="chevron-right" class="go" /> : null}
    </li>
  );
};

export const Empty = ({ children }: { children: ComponentChildren }) => (
  <div class="empty">{children}</div>
);
