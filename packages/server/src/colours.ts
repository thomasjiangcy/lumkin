export type Lch = readonly [lightness: number, chroma: number, hue: number];

const toLinear = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toGamma = (value: number) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;

const linearOf = (hex: string): readonly [number, number, number] => {
  const number = Number.parseInt(hex.slice(1), 16);
  const part = (shift: number) => toLinear(((number >> shift) & 255) / 255);

  return [part(16), part(8), part(0)];
};

export const lchOf = (hex: string): Lch => {
  const [r, g, b] = linearOf(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const green = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const blue = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(green, blue),
    Math.atan2(blue, green),
  ];
};

const linearFrom = ([lightness, chroma, hue]: Lch) => {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

const canBeShown = (colour: Lch) =>
  linearFrom(colour).every((value) => value >= -0.0005 && value <= 1.0005);

const strongestShown = ([lightness, chroma, hue]: Lch): Lch => {
  if (canBeShown([lightness, chroma, hue])) {
    return [lightness, chroma, hue];
  }
  let low = 0;
  let high = chroma;

  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2;

    if (canBeShown([lightness, middle, hue])) {
      low = middle;
    } else {
      high = middle;
    }
  }

  return [lightness, low, hue];
};

export const hexOf = (colour: Lch) => {
  const parts = linearFrom(strongestShown(colour)).map((value) => {
    const shown = Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, value)))));

    return Math.round(shown * 255)
      .toString(16)
      .padStart(2, "0");
  });

  return `#${parts.join("")}`;
};

export const hexFrom = (red: number, green: number, blue: number) =>
  `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}`;

const luminance = (hex: string) => {
  const [r, g, b] = linearOf(hex);

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (one: string, other: string) => {
  const [a, b] = [luminance(one), luminance(other)];

  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

export const readableOn = (
  grounds: ReadonlyArray<string>,
  [wanted, chroma, hue]: Lch,
  least: number,
  go: "darker" | "lighter",
) => {
  const step = go === "darker" ? -0.005 : 0.005;

  for (let lightness = wanted; lightness >= 0 && lightness <= 1; lightness += step) {
    const hex = hexOf([lightness, chroma, hue]);

    if (grounds.every((ground) => contrast(hex, ground) >= least)) {
      return hex;
    }
  }

  return go === "darker" ? "#000000" : "#ffffff";
};

export const apart = (one: number, other: number) => {
  const difference = Math.abs(one - other) % 360;

  return Math.min(difference, 360 - difference);
};
