import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { NookScene } from "@lumkin/api/nooks.ts";
import { flame, swaying } from "./flame.ts";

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

type Point = readonly [x: number, y: number];

export type Moves = {
  readonly about?: Point;
  readonly move?: ReadonlyArray<readonly [at: number, x: number, y: number]>;
  readonly turn?: ReadonlyArray<readonly [at: number, degrees: number]>;
  readonly scale?: ReadonlyArray<readonly [at: number, wide: number, tall: number]>;
  readonly shown?: ReadonlyArray<readonly [at: number, opacity: number]>;
};

type Thing = {
  readonly name: string;
  readonly parts: ReadonlyArray<Part>;
  readonly moves?: Moves;
  readonly onlyPlaying?: boolean;
};

export type Lumkin = {
  readonly at: Point;
  readonly size: number;
  readonly look?: Point;
  readonly asleep?: boolean;
  readonly lean?: number;
  readonly wearing?: { readonly name: string; readonly parts: ReadonlyArray<Part> };
  readonly moves: Moves;
  readonly eyes?: Moves;
};

type Layer = Thing | Lumkin;
type Wall = "warm" | "sky" | "butter" | "leaf";
type Scene = {
  readonly wall: Wall;
  readonly seconds: number;
  readonly inside: ReadonlyArray<Layer>;
};

export const isThing = (layer: Layer): layer is Thing => "parts" in layer;

export const eyesOf = ({ look = [0, 0], asleep = false }: Lumkin): Part =>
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
      ];

const standing = ({ at: [x, y], size, lean = 0 }: Lumkin) => ({
  transform: `rotate(${lean} ${x} ${y}) translate(${x - 12 * size} ${y - 22.5 * size}) scale(${size})`,
});

const outer: Part = ["path", { d: flame.outer, fill: "var(--flame)" }];
const heart: Part = ["path", { d: flame.heart, fill: "var(--flame-heart)" }];

const partsOf = (layer: Layer): ReadonlyArray<Part> =>
  isThing(layer)
    ? layer.onlyPlaying === true
      ? []
      : layer.parts
    : [["g", standing(layer), [outer, heart, eyesOf(layer), ...(layer.wearing?.parts ?? [])]]];

const ringing = (
  from: number,
  to: number,
  swings: number,
  degrees: number,
): NonNullable<Moves["turn"]> => [
  [0, 0],
  [from, 0],
  ...Array.from({ length: swings }, (_, swing) => {
    const through = (swing + 0.5) / swings;

    return [
      from + (to - from) * through,
      (swing % 2 === 0 ? 1 : -1) * degrees * (1 - through) ** 2,
    ] as const;
  }),
  [to, 0],
  [1, 0],
];

const falling = (from: number, across: number): Thing => ({
  name: "drop",
  parts: [["ellipse", { cx: "61.5", cy: "59", rx: "1.1", ry: "1.5", fill: colour("prop") }]],
  onlyPlaying: true,
  moves: {
    move: [
      [0, across, 0],
      [from, across, 0],
      [from + 0.11, across, 9.5],
      [1, across, 0],
    ],
    shown: [
      [0, 0],
      [from, 0],
      [from + 0.01, 1],
      [from + 0.1, 1],
      [from + 0.11, 0],
      [1, 0],
    ],
  },
});

const note: ReadonlyArray<Part> = [
  shape("prop-2", "M67.4 40.5V51.5H65.8V44.5Z"),
  shape("prop-2", "M65.8 38.5C66.8 41 70.5 41 70 45.5 69 43.5 67.4 43.5 65.8 43Z"),
  ["ellipse", { cx: "64.2", cy: "51.2", rx: "3.2", ry: "2.5", fill: colour("prop-2") }],
];

const kick: Moves["move"] = [
  [0, 0, 0],
  [0.34, 0, 0],
  [0.38, 0, 1.4],
  [0.5, 0, 0],
  [1, 0, 0],
];

const glinting = (
  name: string,
  [x, y, r]: readonly [x: number, y: number, r: number],
  [from, brightest, to]: readonly [from: number, brightest: number, to: number],
  size: number,
): Thing => ({
  name,
  parts: [star(x, y, r)],
  moves: {
    about: [x, y],
    turn: [
      [0, 0],
      [from, 0],
      [brightest, 40],
      [to, 0],
      [1, 0],
    ],
    scale: [
      [0, 1, 1],
      [from, 1, 1],
      [brightest, size, size],
      [to, 1, 1],
      [1, 1, 1],
    ],
  },
});

const resting: Scene = {
  wall: "warm",
  seconds: 5.2,
  inside: [
    {
      at: [48, 83],
      size: 2.25,
      moves: {
        turn: [
          [0, 0],
          [0.1, -4],
          [0.26, -4],
          [0.36, 4],
          [0.5, 4],
          [0.62, 0],
          [1, 0],
        ],
        scale: [
          [0, 1, 1],
          [0.6, 1, 1],
          [0.76, 1.03, 0.94],
          [0.84, 1.03, 0.94],
          [0.9, 0.98, 1.04],
          [0.97, 1, 1],
          [1, 1, 1],
        ],
        move: [
          [0, 0, 0],
          [0.84, 0, 0],
          [0.9, 0, -2.2],
          [0.97, 0, 0],
          [1, 0, 0],
        ],
      },
      eyes: {
        move: [
          [0, 0, 0],
          [0.08, -0.9, -0.2],
          [0.26, -0.9, -0.2],
          [0.34, 0.9, -0.2],
          [0.5, 0.9, -0.2],
          [0.6, 0, 0],
          [1, 0, 0],
        ],
        scale: [
          [0, 1, 1],
          [0.6, 1, 1],
          [0.74, 1, 0.2],
          [0.84, 1, 0.2],
          [0.88, 1, 1],
          [1, 1, 1],
        ],
      },
    },
  ],
};

const scenes: Readonly<Record<typeof NookScene.Type, Scene>> = {
  resting,
  reading: {
    wall: "butter",
    seconds: 4.6,
    inside: [
      {
        at: [48, 75],
        size: 2.1,
        look: [0, 0.35],
        moves: {
          turn: [
            [0, 0],
            [0.12, -2],
            [0.54, 2],
            [0.64, 4],
            [0.84, -4],
            [1, 0],
          ],
          move: [
            [0, 0, 0],
            [0.12, 0, 0.8],
            [0.56, 0, 0.8],
            [0.7, 0, -0.4],
            [1, 0, 0],
          ],
        },
        eyes: {
          move: [
            [0, 0, 0],
            [0.12, -0.75, 0.25],
            [0.3, 0.75, 0.25],
            [0.36, -0.75, 0.25],
            [0.54, 0.75, 0.25],
            [0.62, 0.9, -0.1],
            [0.84, -0.9, -0.1],
            [1, 0, 0],
          ],
        },
      },
      {
        name: "sheet",
        parts: [shape("sheet", "M48 73.5 31.5 69.5V80L48 84 64.5 80V69.5Z")],
      },
      {
        name: "page",
        onlyPlaying: true,
        parts: [
          [
            "path",
            {
              d: "M48 73.5 64.5 69.5V80L48 84Z",
              fill: colour("sheet"),
              stroke: colour("ledge"),
              "stroke-width": ".6",
              "stroke-linejoin": "round",
            },
          ],
        ],
        moves: {
          about: [48, 73.5],
          turn: [
            [0, 0],
            [0.58, 0],
            [0.65, -14],
            [0.79, 14],
            [0.86, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.58, 1, 1],
            [0.86, -1, 1],
            [1, -1, 1],
          ],
          shown: [
            [0, 0],
            [0.57, 0],
            [0.58, 1],
            [0.86, 1],
            [0.87, 0],
            [1, 0],
          ],
        },
      },
      {
        name: "book",
        parts: [
          shape("prop", "M48 76 29.5 71.5V81L48 85.5Z"),
          shape("prop-2", "M48 76 66.5 71.5V81L48 85.5Z"),
        ],
      },
    ],
  },
  watering: {
    wall: "leaf",
    seconds: 4.2,
    inside: [
      {
        at: [35, 83],
        size: 1.8,
        look: [0.7, 0.1],
        lean: 4,
        moves: {
          turn: [
            [0, 0],
            [0.2, 8],
            [0.68, 8],
            [0.84, -2],
            [1, 0],
          ],
        },
        eyes: {
          move: [
            [0, 0, 0],
            [0.2, 0.3, 0.5],
            [0.3, 0.3, 0.5],
            [0.68, 0.3, 0.3],
            [0.86, 0, -0.2],
            [1, 0, 0],
          ],
        },
      },
      {
        name: "plant",
        parts: [
          line("green", 2, "M64 76V69"),
          shape(
            "green",
            "M64 71C59.5 71.5 57.5 69 57.5 66 61.5 65.5 64 67.5 64 71ZM64 69.5C64 65.5 66.5 63.5 70.5 63.8 70.5 67.5 68 69.8 64 69.5Z",
          ),
        ],
        moves: {
          about: [64, 76],
          turn: ringing(0.3, 0.95, 8, 7),
          scale: [
            [0, 1, 1],
            [0.28, 1, 1],
            [0.7, 1.3, 1.3],
            [0.88, 1.3, 1.3],
            [1, 1, 1],
          ],
        },
      },
      { name: "pot", parts: [shape("clay", "M57 75.5H71L69.5 84H58.5Z")] },
      {
        name: "can",
        parts: [
          turned(20, 49, 57, [
            line("prop-2", 2, "M43.5 53.5a4.5 4.5 0 0 0 0 7"),
            line("prop-2", 2.6, "M53 60 60 53.5"),
            box("prop", [43.5, 51.5, 10.5, 11, 1.8]),
          ]),
        ],
        moves: {
          about: [49, 57],
          turn: [
            [0, 0],
            [0.2, 20],
            [0.68, 20],
            [0.86, 0],
            [1, 0],
          ],
          move: [
            [0, 0, 0],
            [0.2, 2, -3],
            [0.68, 2, -3],
            [0.86, 0, 0],
            [1, 0, 0],
          ],
        },
      },
      {
        name: "drips",
        parts: [line("prop", 1.8, "M62.5 58.5v1.5M65.5 60v1.5")],
        moves: {
          shown: [
            [0, 1],
            [0.1, 0],
            [0.9, 0],
            [1, 1],
          ],
        },
      },
      ...[0, 1.3, 2.6, 0, 1.3, 2.6].map((across, drop) => falling(0.2 + drop * 0.075, across)),
    ],
  },
  keys: {
    wall: "sky",
    seconds: 3.8,
    inside: [
      {
        at: [40, 83],
        size: 2.05,
        look: [0.5, 0],
        lean: 3,
        moves: {
          turn: [
            [0, 0],
            [0.12, -4],
            [0.24, 11],
            [0.36, 2],
            [0.6, -3],
            [1, 0],
          ],
          move: [
            [0, 0, 0],
            [0.3, 0, 0],
            [0.42, 0, -1.5],
            [0.54, 0, 0],
            [1, 0, 0],
          ],
        },
        eyes: {
          move: [
            [0, 0, 0],
            [0.24, 0.4, 0],
            [0.4, 0.5, -0.7],
            [0.75, 0.5, -0.5],
            [1, 0, 0],
          ],
        },
      },
      {
        name: "key",
        parts: [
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
        moves: { about: [63, 83], turn: ringing(0.2, 0.92, 7, 17) },
      },
    ],
  },
  music: {
    wall: "warm",
    seconds: 4.8,
    inside: [
      {
        at: [47, 83],
        size: 2.2,
        asleep: true,
        lean: -3,
        wearing: {
          name: "headphones",
          parts: [
            line("prop-2", 1.4, "M5.3 15.5C5.3 6 18.7 6 18.7 15.5"),
            box("prop", [3.6, 13.8, 3.2, 5.6, 1.4]),
            box("prop", [17.2, 13.8, 3.2, 5.6, 1.4]),
          ],
        },
        moves: {
          turn: [
            [0, 0],
            [0.125, 6],
            [0.375, -6],
            [0.625, 6],
            [0.875, -6],
            [1, 0],
          ],
          move: Array.from(
            { length: 9 },
            (_, beat) => [beat / 8, 0, beat % 2 === 0 ? 0 : -1.6] as const,
          ),
        },
      },
      {
        name: "note",
        parts: note,
        moves: {
          about: [65, 46],
          turn: [
            [0, 0],
            [0.125, 9],
            [0.375, -9],
            [0.625, 9],
            [0.875, -9],
            [1, 0],
          ],
          move: [
            [0, 0, 0],
            [0.385, 0, -10],
            [0.4, 0, 3],
            [0.87, 0, -10],
            [0.885, 0, 3],
            [1, 0, 0],
          ],
          shown: [
            [0, 1],
            [0.27, 1],
            [0.385, 0],
            [0.4, 0],
            [0.48, 1],
            [0.76, 1],
            [0.87, 0],
            [0.885, 0],
            [0.97, 1],
            [1, 1],
          ],
        },
      },
      {
        name: "note",
        parts: note,
        onlyPlaying: true,
        moves: {
          about: [65, 46],
          turn: [
            [0, 0],
            [0.125, -9],
            [0.375, 9],
            [0.625, -9],
            [0.875, 9],
            [1, 0],
          ],
          scale: [
            [0, 0.8, 0.8],
            [1, 0.8, 0.8],
          ],
          move: [
            [0, -35, 4],
            [0.135, -35, 4],
            [0.6, -35, -9],
            [0.635, -35, 4],
            [0.98, -35, -6],
            [1, -35, 4],
          ],
          shown: [
            [0, 0],
            [0.135, 0],
            [0.235, 1],
            [0.46, 1],
            [0.6, 0],
            [0.635, 0],
            [0.735, 1],
            [0.88, 1],
            [0.98, 0],
            [1, 0],
          ],
        },
      },
    ],
  },
  photos: {
    wall: "butter",
    seconds: 4,
    inside: [
      {
        at: [48, 74],
        size: 2.1,
        look: [0, -0.1],
        moves: {
          turn: [
            [0, 0],
            [0.18, 3],
            [0.42, 3],
            [0.56, -3],
            [0.8, 2],
            [1, 0],
          ],
          move: [
            [0, 0, 0],
            [0.18, 0, 5],
            [0.42, 0, 5],
            [0.54, 0, -2.5],
            [0.7, 0, 0],
            [1, 0, 0],
          ],
        },
        eyes: {
          move: [
            [0, 0, 0],
            [0.5, 0, 0],
            [0.62, 0.6, -0.4],
            [0.76, 0.6, -0.4],
            [0.9, 0, 0],
            [1, 0, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.12, 1, 1],
            [0.2, 1, 0.25],
            [0.42, 1, 0.25],
            [0.5, 1, 1],
            [0.77, 1, 1],
            [0.8, 1, 0.1],
            [0.83, 1, 1],
            [1, 1, 1],
          ],
        },
      },
      {
        name: "camera",
        parts: [
          box("prop-2", [42, 66.5, 12, 6, 2]),
          box("prop", [32, 69, 32, 15.5, 3]),
          dot("sheet", 48, 76.8, 5.6),
        ],
        moves: {
          about: [48, 76.8],
          move: kick,
          turn: [
            [0, 0],
            [0.34, 0],
            [0.38, -2],
            [0.5, 0],
            [1, 0],
          ],
        },
      },
      {
        name: "lens",
        parts: [dot("prop-2", 48, 76.8, 3.2)],
        moves: {
          about: [48, 76.8],
          move: kick,
          scale: [
            [0, 1, 1],
            [0.32, 1, 1],
            [0.37, 0.25, 0.25],
            [0.46, 1, 1],
            [1, 1, 1],
          ],
        },
      },
      {
        name: "flash",
        parts: [star(66, 60, 6)],
        moves: {
          about: [66, 60],
          turn: [
            [0, 0],
            [0.2, 0],
            [0.35, -40],
            [0.6, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.2, 0, 0],
            [0.35, 0, 0],
            [0.41, 1.6, 1.6],
            [0.56, 1, 1],
            [1, 1, 1],
          ],
        },
      },
    ],
  },
  stars: {
    wall: "sky",
    seconds: 5.4,
    inside: [
      {
        at: [34, 83],
        size: 1.8,
        look: [0.7, -0.6],
        lean: 4,
        moves: {
          turn: [
            [0, 0],
            [0.12, 7],
            [0.36, 5],
            [0.46, -7],
            [0.62, -5],
            [0.84, 0],
            [1, 0],
          ],
          move: [
            [0, 0, 0],
            [0.36, 0, 0],
            [0.44, 0, -1.8],
            [0.54, 0, 0],
            [1, 0, 0],
          ],
        },
        eyes: {
          move: [
            [0, 0, 0],
            [0.12, 0, 0.9],
            [0.36, 0, 1],
            [0.46, -0.5, -0.3],
            [0.62, -0.5, -0.3],
            [0.84, 0, 0],
            [1, 0, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.08, 1, 1],
            [0.14, 1, 0.45],
            [0.36, 1, 0.45],
            [0.42, 1, 1],
            [1, 1, 1],
          ],
        },
      },
      { name: "stand", parts: [line("prop-2", 2, "M60 63 53 83M60 63 67 83M60 63V83")] },
      {
        name: "telescope",
        parts: [
          turned(-35, 60, 61, [
            box("prop-2", [48, 58, 13, 6, 1.5]),
            box("prop", [58, 56.5, 14, 9, 1.8]),
          ]),
        ],
        moves: {
          about: [60, 61],
          turn: [
            [0, 0],
            [0.1, 0],
            [0.34, -27],
            [0.56, -27],
            [0.82, 0],
            [1, 0],
          ],
        },
      },
      glinting("near-star", [64, 37, 5], [0.02, 0.1, 0.22], 1.5),
      glinting("far-star", [50, 28, 3.2], [0.34, 0.44, 0.58], 1.9),
    ],
  },
};

const wallIn = (wall: Wall): Thing => ({
  name: `wall-${wall}`,
  parts: [
    shape("frame", "M12 84V46a36 36 0 0 1 72 0V84Z"),
    shape(`${wall}-2`, "M20 84V46a28 28 0 0 1 56 0V84Z"),
    shape(wall, "M28 84V51A28 28 0 0 1 66.63 25.1A28 28 0 0 1 76 46V84Z"),
    box("ledge", [6, 82, 84, 8, 3]),
  ],
});

const draw = <M>(
  h: Html.H<M>,
  [tag, attributes, parts = []]: Part,
): View.Children<M, never>[number] =>
  h[tag].attrs(attributes).children(...parts.map((part) => draw(h, part)));

const isScene = Schema.is(NookScene);

export const playOf = (name: string) => {
  const { wall, seconds, inside } = isScene(name) ? scenes[name] : resting;

  return { seconds, layers: [wallIn(wall), ...inside] };
};

export const artOf = (scene: string) => playOf(scene).layers.flatMap(partsOf);

const picture = <M>(h: Html.H<M>) =>
  h.svg.class("nook-art").attrs({ viewBox: "0 0 96 96", "aria-hidden": "true" });

export const NookArt = <M>(h: Html.H<M>, scene: string) =>
  picture(h).children(...artOf(scene).map((part) => draw(h, part)));

export const lumkinMoves = ({
  at,
  moves,
  eyes,
}: Lumkin): Readonly<Record<"body" | "eyes", Moves>> => ({
  body: { about: at, ...moves },
  eyes: { about: [12, 18], ...eyes },
});

export const movesIn = (scene: string): ReadonlyArray<Moves> =>
  playOf(scene).layers.flatMap((layer) => {
    if (isThing(layer)) {
      return [layer.moves ?? {}];
    }
    const { body, eyes } = lumkinMoves(layer);

    return [body, eyes];
  });

export const MovingNook = <M>(h: Html.H<M>, scene: string) => {
  const moving = () => h.g.attr("data-moves", "");

  return picture(h)
    .class("moving")
    .children(
      ...playOf(scene).layers.map((layer) =>
        isThing(layer)
          ? moving()
              .attr("opacity", layer.onlyPlaying === true ? "0" : "1")
              .children(...layer.parts.map((part) => draw(h, part)))
          : moving().children(
              h.g
                .attrs(standing(layer))
                .children(
                  h.path
                    .class("outer")
                    .attrs(outer[1])
                    .style(swaying(flame.outer, flame.sway?.outer)),
                  h.path
                    .class("heart")
                    .attrs(heart[1])
                    .style(swaying(flame.heart, flame.sway?.heart)),
                  moving().children(draw(h, eyesOf(layer))),
                  ...(layer.wearing?.parts ?? []).map((part) => draw(h, part)),
                ),
            ),
      ),
    );
};
