import { find } from "./find.ts";
import { Spring } from "./spring.ts";

export type Point = readonly [x: number, y: number];

const body = find("#body", SVGGElement);
const eyes = find("#eyes", SVGGElement);
const ground = find("#ground", SVGEllipseElement);

export const flame = find("#lumkin", SVGSVGElement);
export const calm = matchMedia("(prefers-reduced-motion: reduce)");

const lookX = new Spring(170, 22);
const lookY = new Spring(170, 22);
const lean = new Spring(70, 11);
const squash = new Spring(320, 15);
const hop = new Spring(210, 17);
const lids = new Spring(900, 50, 1);
const springs = [lookX, lookY, lean, squash, hop, lids];

let target: Point | undefined;
let pointer: Point | undefined;
let pointerMovedAt = -Infinity;
let eyesShutUntil = 0;
let blinkAt = 1800;
let pokes = 0;
let pokedAt = -Infinity;

export const lookAt = (point: Point | undefined) => {
  target = point;
};

export const shutEyes = (ms: number) => {
  eyesShutUntil = Math.max(eyesShutUntil, performance.now() + ms);
};

export const jump = () => {
  shutEyes(420);

  if (!calm.matches) {
    squash.speed -= 8;
    hop.speed += 27;
  }
};

export const onThirdPoke = (react: () => void) =>
  body.addEventListener("pointerdown", () => {
    const now = performance.now();
    pokes = now - pokedAt < 900 ? pokes + 1 : 1;
    pokedAt = now;
    shutEyes(260);

    if (!calm.matches) {
      squash.speed -= 15;
      lean.speed += Math.random() < 0.5 ? -60 : 60;
    }
    if (pokes === 3) {
      pokes = 0;
      react();
    }
  });

const look = (now: number) => {
  const point = pointer && now - pointerMovedAt < 1600 ? pointer : target;

  if (!point) {
    lookX.to = 0;
    lookY.to = 0;
    return;
  }

  const { left, top, width, height } = flame.getBoundingClientRect();
  const x = point[0] - (left + width / 2);
  const y = point[1] - (top + height * 0.75);
  const distance = Math.hypot(x, y) || 1;
  const pull = Math.min(1, distance / 160);

  lookX.to = (x / distance) * pull * 1.25;
  lookY.to = (y / distance) * pull * (y < 0 ? 1.3 : 0.75);
};

const blink = (now: number) => {
  if (now > blinkAt) {
    shutEyes(110);
    blinkAt = now + (Math.random() < 0.18 ? 260 : 2400 + Math.random() * 3600);
  }
  lids.to = now < eyesShutUntil ? 0.1 : 1;
};

const draw = () => {
  const tall = Math.max(0.7, 1 + squash.at * 0.28 + Math.min(0.08, hop.at * 0.05));
  const wide = 1 / tall;

  body.setAttribute(
    "transform",
    `translate(12 ${22.6 - hop.at * 2.6}) rotate(${lean.at}) scale(${wide} ${tall}) translate(-12 -22.6)`,
  );
  eyes.setAttribute(
    "transform",
    `translate(${lookX.at} ${18 + lookY.at}) scale(1 ${Math.max(0.08, lids.at)}) translate(0 -18)`,
  );
  ground.setAttribute("rx", String((5.6 * wide) / (1 + hop.at * 0.35)));
};

export const moveFlame = (now: number, seconds: number) => {
  look(now);
  blink(now);
  lean.to = calm.matches ? 0 : lookX.to * 2.6 + Math.sin(now / 1500) * 1.1;

  for (const spring of springs) {
    spring.step(seconds / 2);
    spring.step(seconds / 2);
  }
  if (hop.at < 0) {
    squash.speed += hop.speed * 0.6;
    hop.at = 0;
    hop.speed = 0;
  }
  draw();
};

const follow = ({ clientX, clientY }: PointerEvent) => {
  pointer = [clientX, clientY];
  pointerMovedAt = performance.now();
};

addEventListener("pointermove", follow, { passive: true });
addEventListener("pointerdown", follow, { passive: true });
