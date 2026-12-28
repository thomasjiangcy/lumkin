import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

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
  const [filled, setFilled] = useState(open);

  if (open && !filled) {
    setFilled(true);
  }

  useEffect(() => {
    const dialog = ref.current;

    if (dialog === null || open === dialog.open) {
      return;
    }
    if (open) {
      typedIn.current = false;
      dialog.showModal();
      dialog.focus();
    } else {
      dialog.close();
    }
  }, [open, filled]);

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
          onClose();
        }
      }}
      onClose={(event) => {
        if (event.target === ref.current && open) {
          onClose();
        }
      }}
      onTransitionEnd={(event) => {
        if (event.target === ref.current && !open) {
          setFilled(false);
        }
      }}
      onClick={(event) => {
        const dialog = event.currentTarget;

        if (event.target === dialog && !typedIn.current && isOutside(event, dialog)) {
          onClose();
        }
      }}
    >
      {filled ? (
        <>
          <div class="dialog-bar">
            <h2>{label}</h2>
            <button type="button" class="icon-only" aria-label={words().close} onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
          {children}
        </>
      ) : null}
    </dialog>
  );
};
