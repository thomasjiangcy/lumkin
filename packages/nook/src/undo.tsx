import { useEffect, useState } from "preact/hooks";

import { messageOf } from "./bridge.ts";
import { words } from "./words.ts";

const shownFor = 7000;

type Said = { readonly text: string; readonly undo?: (() => unknown) | undefined };

let say: (said: Said) => void = () => {};

export const showUndo = (text: string, undo?: () => unknown) => say({ text, undo });

export const Undo = () => {
  const [said, setSaid] = useState<Said>();

  useEffect(() => {
    say = setSaid;
  }, []);

  useEffect(() => {
    if (said === undefined) {
      return;
    }
    const timer = setTimeout(() => setSaid(undefined), shownFor);

    return () => clearTimeout(timer);
  }, [said]);

  const undo = async () => {
    setSaid(undefined);
    try {
      await said?.undo?.();
    } catch (error) {
      setSaid({ text: messageOf(error) });
    }
  };

  return (
    <div class="undo" role="status">
      {said === undefined ? null : (
        <div>
          <span>{said.text}</span>
          {said.undo === undefined ? null : (
            <button type="button" onClick={undo}>
              {words().undo}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
