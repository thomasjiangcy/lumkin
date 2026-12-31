import { Mount, UiSchema } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { Spot } from "@lumkin/api/live.ts";

import {
  around,
  type Camera,
  closeScale,
  filled,
  isCloser,
  moved,
  type Place,
  placed,
  whole,
  wholeScale,
} from "./camera.ts";

export const Look = Schema.Literals(["follow", "whole", "own", "fill"]);
export const Screen = Schema.Struct({ width: Schema.Int, height: Schema.Int });

export const CameraMessage = UiSchema.TaggedEnum({
  Framed: { isClose: Schema.Boolean, canZoom: Schema.Boolean },
  LookedAround: {},
});

const stillATap = 6;
const doubleTap = 300;
const largestDot = 2;
const dotScale = 0.75;

const between = ([a, b]: ReadonlyArray<Place>) =>
  a === undefined
    ? { x: 0, y: 0, apart: 0 }
    : b === undefined
      ? { ...a, apart: 0 }
      : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.hypot(a.x - b.x, a.y - b.y) };

export const PointCamera = Mount.makeStream(
  "PointCamera",
  {
    args: {
      screen: Screen,
      spot: Schema.NullOr(Spot),
      look: Look,
      typingAbove: Schema.NullOr(Schema.Finite),
    },
  },
  (stage: HTMLElement, first, changes) =>
    Stream.callback<typeof CameraMessage.Type>(
      Effect.fnUntraced(function* (queue) {
        const page = stage.querySelector<HTMLElement>(".live-screen");
        let wanted = first;
        let camera: Camera = { scale: 1, x: 0, y: 0 };
        let framed = "";
        const fingers = new Map<number, Place>();
        let grip: { readonly at: ReturnType<typeof between>; readonly camera: Camera } | null =
          null;
        let travelled = 0;
        let tappedAt = 0;

        const room = () => ({ width: stage.clientWidth, height: stage.clientHeight });

        const show = (next: Camera, glides: boolean) => {
          const { screen } = wanted;
          const isClose = isCloser(next.scale, wholeScale(room(), screen));
          const canZoom = isCloser(closeScale(room(), screen), wholeScale(room(), screen));

          camera = next;
          page?.toggleAttribute("data-glides", glides);
          page?.style.setProperty(
            "transform",
            `translate(${next.x}px, ${next.y}px) scale(${next.scale})`,
          );
          page?.style.setProperty(
            "--dot",
            `${Math.min(largestDot, Math.max(1, dotScale / next.scale))}`,
          );
          if (framed !== `${isClose} ${canZoom}`) {
            framed = `${isClose} ${canZoom}`;
            Queue.offerUnsafe(queue, CameraMessage.Framed({ isClose, canZoom }));
          }
        };

        const aim = (glides: boolean) => {
          const { screen, spot, look, typingAbove } = wanted;

          if (look === "fill") {
            return show(filled(room(), screen, typingAbove), false);
          }
          show(
            look === "own"
              ? placed(room(), screen, camera)
              : look === "whole" || spot === null
                ? whole(room(), screen)
                : around(room(), screen, spot),
            glides,
          );
        };

        const lookAround = (next: Camera, glides = false) => {
          show(next, glides);
          if (wanted.look !== "own") {
            wanted = { ...wanted, look: "own" };
            Queue.offerUnsafe(queue, CameraMessage.LookedAround());
          }
        };

        const placeOf = ({ clientX, clientY }: MouseEvent): Place => {
          const { left, top } = stage.getBoundingClientRect();

          return { x: clientX - left, y: clientY - top };
        };
        const takeHold = () => {
          grip = fingers.size === 0 ? null : { at: between([...fingers.values()]), camera };
        };
        const pressed = (event: PointerEvent) => {
          if (event.button !== 0 || page === null || wanted.look === "fill") {
            return;
          }
          const { a, e, f } = new DOMMatrix(getComputedStyle(page).transform);

          stage.setPointerCapture(event.pointerId);
          show({ scale: a, x: e, y: f }, false);
          fingers.set(event.pointerId, placeOf(event));
          travelled = fingers.size === 1 ? 0 : stillATap;
          takeHold();
        };
        const dragged = (event: PointerEvent) => {
          if (!fingers.has(event.pointerId) || grip === null) {
            return;
          }
          fingers.set(event.pointerId, placeOf(event));
          const { at, camera: from } = grip;
          const to = between([...fingers.values()]);

          travelled = Math.max(travelled, Math.hypot(to.x - at.x, to.y - at.y));
          if (travelled >= stillATap) {
            const scale = at.apart === 0 ? from.scale : (from.scale * to.apart) / at.apart;

            lookAround(moved(room(), wanted.screen, from, { scale, at, to }));
          }
        };
        const released = (event: PointerEvent) => {
          if (!fingers.delete(event.pointerId)) {
            return;
          }
          takeHold();
          if (fingers.size > 0 || travelled >= stillATap || event.type === "pointercancel") {
            return;
          }
          if (event.timeStamp - tappedAt >= doubleTap) {
            tappedAt = event.timeStamp;
            return;
          }
          const smallest = wholeScale(room(), wanted.screen);
          const scale = isCloser(camera.scale, smallest) ? smallest : Math.max(1, smallest * 1.6);

          tappedAt = 0;
          lookAround(moved(room(), wanted.screen, camera, { scale, at: placeOf(event) }), true);
        };
        const scrolled = (event: WheelEvent) => {
          event.preventDefault();
          if (wanted.look === "fill") {
            return;
          }
          const at = placeOf(event);
          const pinches = event.ctrlKey || event.metaKey;

          lookAround(
            moved(room(), wanted.screen, camera, {
              scale: pinches ? camera.scale * Math.exp(-event.deltaY / 200) : camera.scale,
              at,
              to: pinches ? at : { x: at.x - event.deltaX, y: at.y - event.deltaY },
            }),
          );
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const resized = new ResizeObserver(() => aim(false));

            resized.observe(stage);
            stage.addEventListener("pointerdown", pressed);
            stage.addEventListener("pointermove", dragged);
            stage.addEventListener("pointerup", released);
            stage.addEventListener("pointercancel", released);
            stage.addEventListener("wheel", scrolled, { passive: false });

            return resized;
          }),
          (resized) =>
            Effect.sync(() => {
              resized.disconnect();
              stage.removeEventListener("pointerdown", pressed);
              stage.removeEventListener("pointermove", dragged);
              stage.removeEventListener("pointerup", released);
              stage.removeEventListener("pointercancel", released);
              stage.removeEventListener("wheel", scrolled);
            }),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const isSameScreen =
              next.screen.width === wanted.screen.width &&
              next.screen.height === wanted.screen.height;

            const isSameLook = (next.look === "fill") === (wanted.look === "fill");

            wanted = next;
            aim(isSameScreen && isSameLook);
          }),
        );
      }),
    ),
);
