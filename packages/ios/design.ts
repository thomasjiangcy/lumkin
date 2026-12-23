import { flame } from "../web/src/components/flame.ts";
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

const growsWith: Readonly<Record<string, string>> = {
  title: "largeTitle",
  "title-2": "title",
  lead: "body",
  body: "body",
  label: "subheadline",
  small: "footnote",
  note: "caption",
};

const extension = (type: string, lines: ReadonlyArray<string>) =>
  `nonisolated extension ${type} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const contents = (rest: object) =>
  `${JSON.stringify({ ...rest, info: { author: "xcode", version: 1 } }, null, 2)}\n`;

export const filesFor = (document: string): Readonly<Record<string, string>> => {
  const design = designIn(document);
  const flameIn = (theme: "day" | "night") => {
    const filled = (name: string, d = "") =>
      `<path fill="${design.colors.find((color) => color.name === name)?.[theme]}" d="${d}"/>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${flame.size}" height="${flame.size}" viewBox="0 0 ${flame.size} ${flame.size}">${filled("flame", flame.outer)}${filled("flame-heart", flame.heart)}${filled("flame-eye", flame.eyes)}</svg>\n`;
  };

  return {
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
    "Assets.xcassets/Contents.json": contents({}),
    "Assets.xcassets/Flame.imageset/Contents.json": contents({
      images: [
        { filename: "light.svg", idiom: "universal" },
        {
          appearances: [{ appearance: "luminosity", value: "dark" }],
          filename: "dark.svg",
          idiom: "universal",
        },
      ],
      properties: { "preserves-vector-representation": true },
    }),
    "Assets.xcassets/Flame.imageset/light.svg": flameIn("day"),
    "Assets.xcassets/Flame.imageset/dark.svg": flameIn("night"),
  };
};
