import { Mount } from "@effect/ui";
import { Effect } from "effect";

import { flame } from "./flame.ts";
import { atRest, poseAt } from "./flame-pose.ts";

const numbers = /-?\d*\.?\d+/g;

const places = (path: string) => (path.match(numbers) ?? []).map(Number);

const bending = (rest: string, [left, right]: readonly [string, string] = [rest, rest]) => {
  const from = places(rest);
  const towards = { left: places(left), right: places(right) };

  return (lean: number) => {
    const to = lean < 0 ? towards.left : towards.right;
    let place = 0;

    return rest.replace(numbers, () => {
      const start = from[place] ?? 0;
      const end = to[place] ?? start;
      place += 1;

      return String(Number((start + (end - start) * Math.abs(lean)).toFixed(3)));
    });
  };
};

const outer = bending(flame.outer, flame.sway?.outer);
const heart = bending(flame.heart, flame.sway?.heart);
const eyeLine = 18;
const settles = 0.2;
const restingFrame = 1 / 40;

const closer = (from: number, to: number, seconds: number) =>
  to + (from - to) * Math.exp(-seconds / settles);

export const LiveFlame = Mount.make("LiveFlame", {}, (picture: SVGSVGElement) =>
  Effect.gen(function* () {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const sway = Number.parseFloat(getComputedStyle(picture).getPropertyValue("--time-sway"));
    const thread = picture.closest(".thread");
    const isWorking = () => picture.closest("[data-working]") !== null;
    let watchesUntil = 0;
    let working = Number(isWorking());
    let watching = 0;
    let last = performance.now() / 1000;
    const start = last;

    const draw = ({ lean, breath, glow, open, gaze }: ReturnType<typeof poseAt>) => {
      picture.style.rotate = `${5 * lean}deg`;
      picture.style.scale = `${1 - 0.6 * breath} ${1 + breath}`;
      for (const part of picture.querySelectorAll(".outer")) {
        part.setAttribute("d", outer(lean));
      }
      const inner = picture.querySelector<SVGPathElement>(".heart");
      inner?.setAttribute("d", heart(lean));
      inner?.style.setProperty("opacity", String(glow));
      picture
        .querySelector(".eyes")
        ?.setAttribute(
          "transform",
          `translate(${gaze.x} ${eyeLine + gaze.y}) scale(1 ${open}) translate(0 ${-eyeLine})`,
        );
    };
    const atEase = { lean: 0, breath: 0, glow: 1, open: 1, gaze: { x: 0, y: 0 } };
    const frame = (now: number) => {
      const time = now / 1000;
      const passed = time - last;

      next = requestAnimationFrame(frame);
      if (!isWorking() && passed < restingFrame) {
        return;
      }
      last = time;
      working = closer(working, Number(isWorking()), passed);
      watching = closer(watching, Number(time < watchesUntil), passed);
      draw(still.matches ? atEase : poseAt(Math.max(0, time - start), { working, watching, sway }));
    };
    const typed = ({ target }: Event) => {
      const isEmpty = target instanceof HTMLTextAreaElement && target.value === "";

      watchesUntil = isEmpty ? 0 : performance.now() / 1000 + atRest.watches;
    };
    let next = requestAnimationFrame(frame);

    thread?.addEventListener("input", typed);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cancelAnimationFrame(next);
        thread?.removeEventListener("input", typed);
      }),
    );

    return yield* Effect.never;
  }),
);
