import { clothesSpace } from "@lumkin/api/flame.ts";
import { contrast, hexFrom } from "#colours.ts";
import type { Drawing } from "./drawing.ts";

export type Seen = Drawing & {
  readonly shapes: string;
  readonly inside: Uint8Array;
  readonly whole: Uint8Array;
};

export const side = 320;

const grounds = {
  light: ["#dbe8ef", "#f7fafb"],
  dark: ["#222c44", "#2c3855"],
} as const;

type Ground = keyof typeof grounds;

const leastPixels = 150;
const leastEdge = 120;
const mostOutside = 3;
const mostOfEyes = 0.15;
const mostOfBody = 0.55;
const leastContrast = 1.35;
const deep = 8;
const ledge = 3;

const alphaAt = (pixels: Uint8Array, x: number, y: number) =>
  x < 0 || y < 0 || x >= side || y >= side ? 0 : (pixels[(y * side + x) * 4 + 3] ?? 0);

const everyPixel = Array.from({ length: side * side }, (_, index) => ({
  x: index % side,
  y: Math.floor(index / side),
}));

const steps = [-deep, -deep / 2, 0, deep / 2, deep];
const nearby = steps.flatMap((y) => steps.map((x) => [x, y] as const));
const beside = [
  [ledge, 0],
  [-ledge, 0],
  [0, ledge],
  [0, -ledge],
] as const;

const reachesOut = ({ whole }: Seen) => {
  const quarter = side / 4;
  const slack = 1;

  return (
    everyPixel.filter(
      ({ x, y }) =>
        alphaAt(whole, x, y) > 127 &&
        [x, y].some((at) => at < quarter - slack || at >= side - quarter + slack),
    ).length > mostOutside
  );
};

const standsOut = ({ inside }: Seen, body: Uint8Array): Record<Ground, number> | undefined => {
  const known = new Map<string, Record<Ground, boolean>>();
  const shows = (x: number, y: number) => {
    const at = (y * side + x) * 4;
    const hex = hexFrom(inside[at] ?? 0, inside[at + 1] ?? 0, inside[at + 2] ?? 0);
    const before = known.get(hex);

    if (before !== undefined) {
      return before;
    }
    const on = (ground: Ground) =>
      grounds[ground].every((colour) => contrast(hex, colour) >= leastContrast);
    const now = { light: on("light"), dark: on("dark") };

    known.set(hex, now);
    return now;
  };
  const edge = everyPixel.filter(
    ({ x, y }) =>
      alphaAt(inside, x, y) > 200 &&
      alphaAt(body, x, y) < 20 &&
      beside.some(
        ([dx, dy]) => alphaAt(inside, x + dx, y + dy) < 60 && alphaAt(body, x + dx, y + dy) < 20,
      ),
  );

  if (edge.length < leastEdge) {
    return undefined;
  }
  const partOn = (ground: Ground) =>
    edge.filter(({ x, y }) =>
      nearby.some(
        ([dx, dy]) => alphaAt(inside, x + dx, y + dy) >= 200 && shows(x + dx, y + dy)[ground],
      ),
    ).length / edge.length;

  return { light: partOn("light"), dark: partOn("dark") };
};

const share = (part: number) => `${Math.round(part * 100)}%`;

export const problemsWith = (
  seen: ReadonlyArray<Seen>,
  { body, eyes }: { readonly body: Uint8Array; readonly eyes: Uint8Array },
): ReadonlyArray<string> => {
  const bodyPixels = everyPixel.filter(({ x, y }) => alphaAt(body, x, y) > 127);
  const eyePixels = everyPixel.filter(({ x, y }) => alphaAt(eyes, x, y) > 127);
  const hides = (pixels: typeof everyPixel, over: ReadonlyArray<Seen>) =>
    pixels.reduce(
      (hidden, { x, y }) =>
        hidden +
        1 -
        over.reduce((shown, { inside }) => shown * (1 - alphaAt(inside, x, y) / 255), 1),
      0,
    ) / pixels.length;

  const each = seen.flatMap((drawing) => {
    const { name, place, inside } = drawing;
    const onSkin = place === "markings";
    const pixels = (onSkin ? bodyPixels : everyPixel).filter(
      ({ x, y }) => alphaAt(inside, x, y) > 25,
    );
    const out = onSkin ? undefined : standsOut(drawing, body);
    const { from, size } = clothesSpace;

    return [
      ...(pixels.length < leastPixels ? [`${name} can barely be seen.`] : []),
      ...(reachesOut(drawing)
        ? [`${name} reaches outside its space, which is ${from} to ${from + size} both ways.`]
        : []),
      ...(place !== "eyes" && place !== "behind" && hides(eyePixels, [drawing]) > mostOfEyes
        ? [
            `${name} covers your eyes, which are at 10.2,18 and 13.8,18. Glass counts too: draw it behind you, and only its rim in front.`,
          ]
        : []),
      ...(["light", "dark"] as const).flatMap((ground) =>
        out === undefined || out[ground] >= 0.5
          ? []
          : [
              `${name} is hard to see on ${ground} (${grounds[ground].join(" and ")}): only ${share(out[ground])} of its edge stands out. Use a middling colour, or a ${ground === "dark" ? "lighter" : "darker"} outline.`,
            ],
      ),
    ];
  });
  const hidden = hides(
    bodyPixels,
    seen.filter(({ place }) => place !== "behind" && place !== "markings"),
  );

  return [
    ...each,
    ...(hidden > mostOfBody
      ? [`What you wear hides ${share(hidden)} of your body. Keep that under ${share(mostOfBody)}.`]
      : []),
  ];
};
