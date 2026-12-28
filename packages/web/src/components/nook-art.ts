import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { NookScene } from "@lumkin/api/nooks.ts";
import { flame } from "./flame.ts";

type Attributes = Readonly<Record<string, string>>;
export type Part =
  | readonly ["path" | "rect" | "circle" | "ellipse", Attributes]
  | readonly ["g", Attributes, ReadonlyArray<Part>];

const colour = (name: string) => `var(--nook-${name})`;

const shape = (name: string, d: string): Part => ["path", { d, fill: colour(name) }];

const line = (name: string, width: number, d: string): Part => [
  "path",
  {
    d,
    fill: "none",
    stroke: colour(name),
    "stroke-width": `${width}`,
    "stroke-linecap": "round",
  },
];

type Box = readonly [x: number, y: number, width: number, height: number, rx: number];

const box = (name: string, [x, y, width, height, rx]: Box): Part => [
  "rect",
  {
    x: `${x}`,
    y: `${y}`,
    width: `${width}`,
    height: `${height}`,
    rx: `${rx}`,
    fill: colour(name),
  },
];

const dot = (name: string, cx: number, cy: number, r: number): Part => [
  "circle",
  { cx: `${cx}`, cy: `${cy}`, r: `${r}`, fill: colour(name) },
];

const turned = (degrees: number, x: number, y: number, parts: ReadonlyArray<Part>): Part => [
  "g",
  { transform: `rotate(${degrees} ${x} ${y})` },
  parts,
];

const star = (x: number, y: number, r: number) => {
  const [near, far] = [r * 0.2, r];

  return shape(
    "gold",
    `M${x} ${y - far}Q${x + near} ${y - near} ${x + far} ${y}Q${x + near} ${y + near} ${x} ${y + far}Q${x - near} ${y + near} ${x - far} ${y}Q${x - near} ${y - near} ${x} ${y - far}Z`,
  );
};

const lumkin = (
  [x, y, size]: readonly [x: number, y: number, size: number],
  {
    look = [0, 0],
    asleep = false,
    lean = 0,
    wearing = [],
  }: {
    readonly look?: readonly [x: number, y: number];
    readonly asleep?: boolean;
    readonly lean?: number;
    readonly wearing?: ReadonlyArray<Part>;
  } = {},
): Part => [
  "g",
  {
    transform: `rotate(${lean} ${x} ${y}) translate(${x - 12 * size} ${y - 22.5 * size}) scale(${size})`,
  },
  [
    ["path", { d: flame.outer, fill: "var(--flame)" }],
    ["path", { d: flame.heart, fill: "var(--flame-heart)" }],
    asleep
      ? [
          "path",
          {
            d: "M9.3 17.8q.9 1 1.8 0M12.9 17.8q.9 1 1.8 0",
            fill: "none",
            stroke: "var(--flame-eye)",
            "stroke-width": ".6",
            "stroke-linecap": "round",
          },
        ]
      : [
          "path",
          {
            d: flame.eyes ?? "",
            fill: "var(--flame-eye)",
            transform: `translate(${look.join(" ")})`,
          },
        ],
    ...wearing,
  ],
];

type Wall = "warm" | "sky" | "butter" | "leaf";
type Scene = { readonly wall: Wall; readonly inside: ReadonlyArray<Part> };

const resting: Scene = { wall: "warm", inside: [lumkin([48, 83, 2.25])] };

const scenes: Readonly<Record<typeof NookScene.Type, Scene>> = {
  resting,
  reading: {
    wall: "butter",
    inside: [
      lumkin([48, 75, 2.1], { look: [0, 0.35] }),
      shape("sheet", "M48 73.5 31.5 69.5V80L48 84 64.5 80V69.5Z"),
      shape("prop", "M48 76 29.5 71.5V81L48 85.5Z"),
      shape("prop-2", "M48 76 66.5 71.5V81L48 85.5Z"),
    ],
  },
  watering: {
    wall: "leaf",
    inside: [
      lumkin([35, 83, 1.8], { look: [0.7, 0.1], lean: 4 }),
      line("green", 2, "M64 76V69"),
      shape(
        "green",
        "M64 71C59.5 71.5 57.5 69 57.5 66 61.5 65.5 64 67.5 64 71ZM64 69.5C64 65.5 66.5 63.5 70.5 63.8 70.5 67.5 68 69.8 64 69.5Z",
      ),
      shape("clay", "M57 75.5H71L69.5 84H58.5Z"),
      turned(20, 49, 57, [
        line("prop-2", 2, "M43.5 53.5a4.5 4.5 0 0 0 0 7"),
        line("prop-2", 2.6, "M53 60 60 53.5"),
        box("prop", [43.5, 51.5, 10.5, 11, 1.8]),
      ]),
      line("prop", 1.8, "M62.5 58.5v1.5M65.5 60v1.5"),
    ],
  },
  keys: {
    wall: "sky",
    inside: [
      lumkin([40, 83, 2.05], { look: [0.5, 0], lean: 3 }),
      [
        "path",
        {
          d: "M69 51a6 6 0 1 1-12 0a6 6 0 1 1 12 0ZM63 57V83M63 72.5H69.5M63 79.5H68",
          fill: "none",
          stroke: colour("gold"),
          "stroke-width": "4",
        },
      ],
    ],
  },
  music: {
    wall: "warm",
    inside: [
      lumkin([47, 83, 2.2], {
        asleep: true,
        lean: -3,
        wearing: [
          line("prop-2", 1.4, "M5.3 15.5C5.3 6 18.7 6 18.7 15.5"),
          box("prop", [3.6, 13.8, 3.2, 5.6, 1.4]),
          box("prop", [17.2, 13.8, 3.2, 5.6, 1.4]),
        ],
      }),
      shape("prop-2", "M67.4 40.5V51.5H65.8V44.5Z"),
      shape("prop-2", "M65.8 38.5C66.8 41 70.5 41 70 45.5 69 43.5 67.4 43.5 65.8 43Z"),
      ["ellipse", { cx: "64.2", cy: "51.2", rx: "3.2", ry: "2.5", fill: colour("prop-2") }],
    ],
  },
  photos: {
    wall: "butter",
    inside: [
      lumkin([48, 74, 2.1], { look: [0, -0.1] }),
      box("prop-2", [42, 66.5, 12, 6, 2]),
      box("prop", [32, 69, 32, 15.5, 3]),
      dot("sheet", 48, 76.8, 5.6),
      dot("prop-2", 48, 76.8, 3.2),
      star(66, 60, 6),
    ],
  },
  stars: {
    wall: "sky",
    inside: [
      lumkin([34, 83, 1.8], { look: [0.7, -0.6], lean: 4 }),
      line("prop-2", 2, "M60 63 53 83M60 63 67 83M60 63V83"),
      turned(-35, 60, 61, [
        box("prop-2", [48, 58, 13, 6, 1.5]),
        box("prop", [58, 56.5, 14, 9, 1.8]),
      ]),
      star(64, 37, 5),
      star(50, 28, 3.2),
    ],
  },
};

const arch = ({ wall, inside }: Scene): ReadonlyArray<Part> => [
  shape("frame", "M12 84V46a36 36 0 0 1 72 0V84Z"),
  shape(`${wall}-2`, "M20 84V46a28 28 0 0 1 56 0V84Z"),
  shape(wall, "M28 84V51A28 28 0 0 1 66.63 25.1A28 28 0 0 1 76 46V84Z"),
  box("ledge", [6, 82, 84, 8, 3]),
  ...inside,
];

const draw = <M>(
  h: Html.H<M>,
  [tag, attributes, parts = []]: Part,
): View.Children<M, never>[number] =>
  h[tag].attrs(attributes).children(...parts.map((part) => draw(h, part)));

const isScene = Schema.is(NookScene);

export const artOf = (scene: string) => arch(isScene(scene) ? scenes[scene] : resting);

export const NookArt = <M>(h: Html.H<M>, scene: string) =>
  h.svg
    .class("nook-art")
    .attrs({ viewBox: "0 0 96 96", "aria-hidden": "true" })
    .children(...artOf(scene).map((part) => draw(h, part)));
