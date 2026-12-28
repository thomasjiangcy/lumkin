import {
  Armchair,
  ArrowDown,
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  ChevronRight,
  FileText,
  Folder,
  Globe,
  Bell,
  HardDrive,
  Image,
  Laptop,
  MonitorSmartphone,
  Pause,
  PcCase,
  Play,
  Plus,
  Reply,
  RotateCw,
  Search,
  Smartphone,
  Square,
  SquareTerminal,
  Tablet,
  TabletSmartphone,
  UserPlus,
  X,
} from "lucide";

import { flame } from "../web/src/components/flame.ts";
import { marks } from "../web/src/components/logos.ts";
import { artOf, type Part } from "../web/src/components/nook-art.ts";
import { NookScene } from "../api/src/nooks.ts";
import { designIn } from "../web/design.ts";

const camel = (name: string) =>
  name.replaceAll(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

const capital = (name: string) => camel(`-${name}`);

const points = (value: string) => {
  const [, number, unit] = /^([\d.]+)(rem|px)$/.exec(value) ?? [];

  if (number === undefined) {
    throw new Error(`${value} isn't a size in rem or px.`);
  }
  return Number(number) * (unit === "rem" ? 16 : 1);
};

const hex = (color: string) => `0x${color.slice(1).padEnd(8, "f")}`;

const icons = {
  Armchair,
  ArrowDown,
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  ChevronRight,
  FileText,
  Folder,
  Globe,
  Bell,
  HardDrive,
  Image,
  Laptop,
  MonitorSmartphone,
  Pause,
  PcCase,
  Play,
  Plus,
  Reply,
  RotateCw,
  Search,
  Smartphone,
  Square,
  SquareTerminal,
  Tablet,
  TabletSmartphone,
  UserPlus,
  X,
};

const filled = new Set([Pause, Play, Square]);

const written = ([tag, attributes, parts = []]: Part): string =>
  `<${tag} ${Object.entries(attributes)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ")}>${parts.map(written).join("")}</${tag}>`;

const drawn = (icon: (typeof icons)[keyof typeof icons]) => {
  const shapes = icon.map(
    ([tag, attributes]) =>
      `<${tag} ${Object.entries(attributes)
        .map(([name, value]) => `${name}="${value}"`)
        .join(" ")}/>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="${filled.has(icon) ? "#000" : "none"}" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${shapes.join("")}</svg>\n`;
};

const contents = (rest: object) =>
  `${JSON.stringify({ ...rest, info: { author: "xcode", version: 1 } }, null, 2)}\n`;

const dayAndNight = contents({
  images: [
    { filename: "light.svg", idiom: "universal" },
    {
      appearances: [{ appearance: "luminosity", value: "dark" }],
      filename: "dark.svg",
      idiom: "universal",
    },
  ],
  properties: { "preserves-vector-representation": true },
});

const markFiles = Object.entries(marks).flatMap(([name, { viewBox, paths }]) => {
  const shapes = paths.map(
    ({ d, fill }) =>
      `<path fill-rule="evenodd" fill="${fill === "currentColor" ? "#000" : fill}" d="${d}"/>`,
  );
  const isOneColour = paths.every(({ fill }) => fill === "currentColor");

  return [
    [
      `Assets.xcassets/${capital(name)}.imageset/Contents.json`,
      contents({
        images: [{ filename: "mark.svg", idiom: "universal" }],
        properties: {
          "preserves-vector-representation": true,
          "template-rendering-intent": isOneColour ? "template" : "original",
        },
      }),
    ],
    [
      `Assets.xcassets/${capital(name)}.imageset/mark.svg`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="${viewBox}">${shapes.join("")}</svg>\n`,
    ],
  ] as const;
});

const growsWith: Readonly<Record<string, string>> = {
  title: "largeTitle",
  "title-2": "title",
  lead: "body",
  body: "body",
  label: "subheadline",
  small: "footnote",
  note: "caption",
};

const seconds = (duration: string) =>
  Number.parseFloat(duration) / (duration.endsWith("ms") ? 1000 : 1);

const bezier = (curve: string) => /^cubic-bezier\((.+), (.+), (.+), (.+)\)$/.exec(curve);

const round = (value: number) => Number(value.toFixed(3));

const curvesIn = (drawing: string) =>
  [...drawing.matchAll(/([MAC])([^A-Z]+)/g)].reduce<ReadonlyArray<ReadonlyArray<number>>>(
    (curves, [, command, text = ""]) => {
      const numbers = text.trim().split(/[ ,]/).map(Number);

      if (command !== "A") {
        return [...curves, numbers];
      }
      const [startX = 0, y = 0] = curves.at(-1)?.slice(-2) ?? [];
      const [across = 0, down = 0] = numbers;
      const endX = numbers.at(-2) ?? 0;
      const middle = (startX + endX) / 2;
      const bend = 0.5523;

      return [
        ...curves,
        [startX, y + bend * down, middle - bend * across, y + down, middle, y + down],
        [middle + bend * across, y + down, endX, y + bend * down, endX, y],
      ];
    },
    [],
  );

const drawnIn = (rest: string, sway: readonly [string, string] = [rest, rest]) => {
  const [left, right] = sway;
  const drawn = Object.entries({ rest, left, right }).map(
    ([name, drawing]) =>
      `    ${name}: [\n${curvesIn(drawing)
        .map((curve) => `      [${curve.map(round).join(", ")}],\n`)
        .join("")}    ]`,
  );

  return `FlamePart(\n${drawn.join(",\n")}\n  )`;
};

const eyesIn = (drawing = "") =>
  [...drawing.matchAll(/M([\d.]+) ([\d.]+)a([\d.]+) ([\d.]+)/g)].map((eye) => {
    const [, x = 0, y = 0, across = 0, down = 0] = eye.map(Number);

    return `CGRect(x: ${x}, y: ${round(y - down)}, width: ${2 * across}, height: ${2 * down})`;
  });

const iconSize = 1024;

const onIcon = (d = "") => {
  const scale = 30;
  const inset = (iconSize - flame.size * scale) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${iconSize}" height="${iconSize}" viewBox="0 0 ${iconSize} ${iconSize}"><path transform="translate(${inset} ${inset}) scale(${scale})" d="${d}"/></svg>\n`;
};

const iconFill = (color = "") => ({
  solid: `srgb:${[1, 3, 5]
    .map((at) => (Number.parseInt(color.slice(at, at + 2), 16) / 255).toFixed(5))
    .join(",")},1.00000`,
});

const extension = (type: string, lines: ReadonlyArray<string>) =>
  `nonisolated extension ${type} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

export const filesFor = (document: string): Readonly<Record<string, string>> => {
  const design = designIn(document);
  const flameIn = (theme: "day" | "night") => {
    const filled = (name: string, d = "") =>
      `<path fill="${design.colors.find((color) => color.name === name)?.[theme]}" d="${d}"/>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${flame.size}" height="${flame.size}" viewBox="0 0 ${flame.size} ${flame.size}">${filled("flame", flame.outer)}${filled("flame-heart", flame.heart)}${filled("flame-eye", flame.eyes)}</svg>\n`;
  };

  const nookIn = (scene: string, theme: "day" | "night") =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">${artOf(
      scene,
    )
      .map(written)
      .join("")
      .replaceAll(
        /var\(--([\w-]+)\)/g,
        (_, name: string) => design.colors.find((color) => color.name === name)?.[theme] ?? "",
      )}</svg>\n`;

  const iconColour = (name: string) => {
    const color = design.colors.find((one) => one.name === name);

    return { day: iconFill(color?.day), night: iconFill(color?.night) };
  };
  const sky = iconColour("bg");
  const layers = [
    { name: "eyes", colour: iconColour("flame-eye"), tinted: "#000000", d: flame.eyes },
    { name: "heart", colour: iconColour("flame-heart"), tinted: "#ffffff", d: flame.heart },
    { name: "outer", colour: iconColour("flame"), tinted: "#a0a0a0", d: flame.outer },
  ];

  return {
    "AppIcon.icon/icon.json": `${JSON.stringify(
      {
        "fill-specializations": [{ value: sky.day }, { appearance: "dark", value: sky.night }],
        groups: [
          {
            layers: layers.map(({ name, colour, tinted }) => ({
              name,
              "image-name": `${name}.svg`,
              glass: false,
              "fill-specializations": [
                { value: colour.day },
                { appearance: "dark", value: colour.night },
                { appearance: "tinted", value: iconFill(tinted) },
              ],
            })),
            shadow: { kind: "none", opacity: 0 },
            translucency: { enabled: false, value: 0 },
          },
        ],
        "supported-platforms": { squares: "shared" },
      },
      null,
      2,
    )}\n`,
    ...Object.fromEntries(
      layers.map(({ name, d }) => [`AppIcon.icon/Assets/${name}.svg`, onIcon(d)]),
    ),
    "Values.swift": [
      "import SwiftUI\n",
      extension(
        "ShapeStyle where Self == Color",
        design.colors.map(
          ({ name, day, night }) =>
            `static var ${camel(name)}: Color { Color(day: ${hex(day)}, night: ${hex(night)}) }`,
        ),
      ),
      extension(
        "Font",
        Object.entries(design.text).map(([name, size]) => {
          const font = name.startsWith("title")
            ? "InstrumentSerif-Regular"
            : "InstrumentSans-Regular";

          return `static let lumkin${capital(name)} = custom("${font}", size: ${points(size)}, relativeTo: .${growsWith[name]})`;
        }),
      ),
      extension(
        "TimeInterval",
        Object.entries(design.durations).map(
          ([name, duration]) => `static let ${camel(name)}: TimeInterval = ${seconds(duration)}`,
        ),
      ),
      extension(
        "UnitCurve",
        Object.entries(design.curves).flatMap(([name, curve]) => {
          const [, x1, y1, x2, y2] = bezier(curve) ?? [];

          return x1 === undefined
            ? []
            : [
                `static let ${camel(name)} = bezier(\n    startControlPoint: UnitPoint(x: ${x1}, y: ${y1}), endControlPoint: UnitPoint(x: ${x2}, y: ${y2}))`,
              ];
        }),
      ),
      extension("CGFloat", [
        ...Object.entries(design.leading).map(
          ([name, factor]) => `static let leading${capital(name)}: CGFloat = ${factor}`,
        ),
        ...Object.entries(design.space).map(
          ([name, size]) => `static let space${name}: CGFloat = ${points(size)}`,
        ),
        ...Object.entries(design.corners).map(
          ([name, size]) => `static let corner${capital(name)}: CGFloat = ${points(size)}`,
        ),
      ]),
    ].join("\n"),
    "FlameDrawing.swift": `import CoreGraphics

nonisolated enum FlameDrawing {
  static let size: CGFloat = ${flame.size}
  static let outer = ${drawnIn(flame.outer, flame.sway?.outer)}
  static let heart = ${drawnIn(flame.heart, flame.sway?.heart)}
  static let eyes = [
${eyesIn(flame.eyes)
  .map((eye) => `    ${eye},\n`)
  .join("")}  ]
}
`,
    "Assets.xcassets/Contents.json": contents({}),
    "Assets.xcassets/Flame.imageset/Contents.json": dayAndNight,
    "Assets.xcassets/Flame.imageset/light.svg": flameIn("day"),
    "Assets.xcassets/Flame.imageset/dark.svg": flameIn("night"),
    ...Object.fromEntries(
      NookScene.literals.flatMap((scene) => {
        const folder = `Assets.xcassets/Nook${capital(scene)}.imageset`;

        return [
          [`${folder}/Contents.json`, dayAndNight],
          [`${folder}/light.svg`, nookIn(scene, "day")],
          [`${folder}/dark.svg`, nookIn(scene, "night")],
        ];
      }),
    ),
    ...Object.fromEntries(markFiles),
    ...Object.fromEntries(
      Object.entries(icons).flatMap(([name, icon]) => [
        [
          `Assets.xcassets/${name}.imageset/Contents.json`,
          contents({
            images: [{ filename: "icon.svg", idiom: "universal" }],
            properties: {
              "preserves-vector-representation": true,
              "template-rendering-intent": "template",
            },
          }),
        ],
        [`Assets.xcassets/${name}.imageset/icon.svg`, drawn(icon)],
      ]),
    ),
  };
};
