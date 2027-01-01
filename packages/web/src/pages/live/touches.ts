import type { Pointing } from "@lumkin/api/live.ts";

import type { Place } from "./camera.ts";

type Finger = { readonly id: number; readonly at: Place; readonly time: number };

type Doing =
  | { readonly kind: "deciding"; readonly from: Finger; readonly taps: boolean }
  | { readonly kind: "dragging"; readonly from: Finger }
  | {
      readonly kind: "scrolling";
      readonly from: Finger;
      readonly last: Finger;
      readonly speed: Place;
    };

const stillATap = 10;
const holdFor = 500;
const recently = 100;
const slowing = 325;
const slowest = 0.02;

const apart = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y);

export const touchesOn = ({
  tell,
  toScreen,
  scale,
  nextFrame,
}: {
  readonly tell: (message: Pointing) => void;
  readonly toScreen: (place: Place) => Place;
  readonly scale: () => number;
  readonly nextFrame: (run: (time: number) => void) => void;
}) => {
  let doing: Doing | null = null;
  let gliding = 0;
  let left: Place | null = null;

  const moveTo = (place: Place) => tell({ type: "move", ...toScreen(place) });
  const scroll = (by: Place) => {
    const isWaiting = left !== null;

    left = { x: (left?.x ?? 0) - by.x / scale(), y: (left?.y ?? 0) - by.y / scale() };
    if (!isWaiting) {
      nextFrame(() => {
        if (left !== null) {
          tell({ type: "wheel", ...left });
          left = null;
        }
      });
    }
  };
  const glide = (speed: Place, since: number) => {
    const mine = ++gliding;
    let before = since;
    let now = speed;
    const go = (time: number) => {
      if (mine !== gliding || Math.hypot(now.x, now.y) < slowest) {
        return;
      }
      const passed = Math.max(0, time - before);
      const slowed = Math.exp(-passed / slowing);

      before = time;
      scroll({ x: now.x * passed, y: now.y * passed });
      now = { x: now.x * slowed, y: now.y * slowed };
      nextFrame(go);
    };

    nextFrame(go);
  };

  return {
    down: (finger: Finger, taps = true) => {
      gliding++;
      doing ??= { kind: "deciding", from: finger, taps };
    },
    moved: (finger: Finger) => {
      if (doing === null || finger.id !== doing.from.id) {
        return;
      }
      const { from } = doing;

      if (doing.kind === "deciding") {
        if (apart(finger.at, from.at) <= stillATap) {
          return;
        }
        moveTo(from.at);
        if (finger.time - from.time >= holdFor) {
          tell({ type: "button", down: true });
          doing = { kind: "dragging", from };
        } else {
          doing = { kind: "scrolling", from, last: finger, speed: { x: 0, y: 0 } };
        }
      }
      if (doing.kind === "dragging") {
        return moveTo(finger.at);
      }
      if (doing.kind === "scrolling") {
        const { last, speed } = doing;
        const by = { x: finger.at.x - last.at.x, y: finger.at.y - last.at.y };
        const passed = finger.time - last.time;
        const blend = (now: number, before: number) => (0.8 * now) / passed + 0.2 * before;

        scroll(by);
        doing = {
          kind: "scrolling",
          from,
          last: finger,
          speed: passed > 0 ? { x: blend(by.x, speed.x), y: blend(by.y, speed.y) } : speed,
        };
      }
    },
    up: (finger: Finger) => {
      if (doing === null || finger.id !== doing.from.id) {
        return;
      }
      const was = doing;

      doing = null;
      if (was.kind === "deciding") {
        if (was.taps) {
          moveTo(was.from.at);
          tell({ type: "button", down: true });
          tell({ type: "button", down: false });
        }
      } else if (was.kind === "dragging") {
        moveTo(finger.at);
        tell({ type: "button", down: false });
      } else if (finger.time - was.last.time < recently) {
        glide(was.speed, finger.time);
      }
    },
    cancelled: (id: number) => {
      if (doing === null || id !== doing.from.id) {
        return;
      }
      if (doing.kind === "dragging") {
        tell({ type: "button", down: false });
      }
      doing = null;
    },
  };
};
