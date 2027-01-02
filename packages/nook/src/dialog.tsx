import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useRef } from "preact/hooks";

import { holdBack } from "./bridge.ts";
import { Icon } from "./icon.tsx";
import { words } from "./words.ts";

const isOutside = ({ clientX, clientY }: MouseEvent, dialog: HTMLDialogElement) => {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();

  return clientX < left || clientX > right || clientY < top || clientY > bottom;
};

export const Dialog = ({
  open,
  onClose,
  label,
  children,
  class: more,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children?: ComponentChildren;
  class?: string;
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const typedIn = useRef(false);
  const escaped = useRef(false);
  const wasOpen = useRef(false);
  const times = useRef(0);

  if (open && !wasOpen.current) {
    times.current += 1;
  }
  wasOpen.current = open;

  useEffect(() => {
    const dialog = ref.current;

    if (dialog === null || open === dialog.open) {
      return;
    }
    if (open) {
      typedIn.current = false;
      escaped.current = false;
      document.documentElement.toggleAttribute("data-at-once", false);
      dialog.showModal();
      dialog.focus();
    } else {
      document.documentElement.toggleAttribute("data-at-once", escaped.current);
      dialog.close();
    }
  }, [open]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => (open ? holdBack(() => close.current()) : undefined), [open]);

  return (
    <dialog
      ref={ref}
      class={more}
      tabIndex={-1}
      aria-label={label}
      onInput={() => {
        typedIn.current = true;
      }}
      onCancel={(event) => {
        if (event.target === ref.current) {
          event.preventDefault();
          escaped.current = true;
          onClose();
        }
      }}
      onClose={(event) => {
        if (event.target === ref.current && open) {
          onClose();
        }
      }}
      onClick={(event) => {
        const dialog = event.currentTarget;

        if (event.target === dialog && !typedIn.current && isOutside(event, dialog)) {
          onClose();
        }
      }}
    >
      {times.current === 0 ? null : (
        <Fragment key={times.current}>
          <div class="dialog-bar">
            <h2>{label}</h2>
            <button type="button" class="icon-only" aria-label={words().close} onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
          {children}
        </Fragment>
      )}
    </dialog>
  );
};
