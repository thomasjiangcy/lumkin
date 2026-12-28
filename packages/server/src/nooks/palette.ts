import { contrast, hexOf, type Lch, lchOf, readableOn } from "./colours.ts";

export type Paper = "plain" | "tinted" | "bold";

type Pair = readonly [light: string, dark: string];

const papers = {
  plain: {
    tint: 0.003,
    light: { ground: 0.982, recessed: 0.955, line: 0.895, field: 0.962 },
    dark: { ground: 0.185, surface: 0.235, recessed: 0.29, line: 0.37 },
  },
  tinted: {
    tint: 0.0095,
    light: { ground: 0.968, recessed: 0.94, line: 0.895, field: 0.957 },
    dark: { ground: 0.2, surface: 0.252, recessed: 0.305, line: 0.37 },
  },
  bold: {
    tint: 0.036,
    light: { ground: 0.918, recessed: 0.885, line: 0.82, field: 0.957 },
    dark: { ground: 0.255, surface: 0.31, recessed: 0.36, line: 0.44 },
  },
} as const;

const dangerHue = 0.45;
const sand = 1.25;

const softerIfGreen = (hue: number) => (Math.cos(hue - 2.6) > 0.5 ? 0.75 : 1);

const awayFromPink = (hue: number) => (hue > -0.35 && hue < sand ? hue + (sand - hue) * 0.65 : hue);

const tintOf = ([, chroma, hue]: Lch): Pair => [
  hexOf([0.935, Math.min(chroma, 0.042) * softerIfGreen(hue), hue]),
  hexOf([0.345, Math.min(chroma, 0.065), hue]),
];

const onTint = ([light, dark]: Pair, [, chroma, hue]: Lch): Pair => [
  readableOn([light], [0.38, Math.min(chroma, 0.11), hue], 6, "darker"),
  readableOn([dark], [0.88, Math.min(chroma, 0.07), hue], 6, "lighter"),
];

export const paletteOf = ({
  colour,
  second = colour,
  paper,
}: {
  readonly colour: string;
  readonly second?: string | undefined;
  readonly paper: Paper;
}) => {
  const main = lchOf(colour);
  const other = lchOf(second);
  const [lightness, chroma, hue] = main;
  const { tint, light, dark } = papers[paper];

  const muted = Math.min(chroma, 0.12);
  const strength = Math.min(1, muted / 0.05);
  const amount = tint * softerIfGreen(hue);
  const paperHue = awayFromPink(hue);
  const onPaper = (at: number, extra: number, most = 1) =>
    hexOf([at, Math.min(amount + extra, most) * strength, paperHue]);

  const ground: Pair = [onPaper(light.ground, 0), onPaper(dark.ground, 0.008, 0.045)];
  const surface: Pair = [
    hexOf([0.995, amount * 0.25 * strength, paperHue]),
    onPaper(dark.surface, 0.01, 0.045),
  ];
  const recessed: Pair = [onPaper(light.recessed, 0.004), onPaper(dark.recessed, 0.012, 0.045)];
  const lights = [ground[0], surface[0], recessed[0]];
  const darks = [ground[1], surface[1], recessed[1]];

  const readable = (
    [light, lightChroma, lightLeast]: Lch,
    [dark, darkChroma, darkLeast]: Lch,
    at = hue,
  ): Pair => [
    readableOn(lights, [light, lightChroma, at], lightLeast, "darker"),
    readableOn(darks, [dark, darkChroma, at], darkLeast, "lighter"),
  ];

  const ink = readable([0.27, Math.min(muted, 0.035), 10], [0.93, Math.min(muted, 0.012), 9]);
  const accent = readable(
    [Math.min(lightness, 0.58), Math.max(chroma, 0.02), 4.6],
    [Math.max(lightness, 0.74), Math.min(chroma, 0.15), 4.8],
  );
  const onAccent: Pair = [
    contrast("#ffffff", accent[0]) >= 4.5 ? "#ffffff" : ink[0],
    readableOn([accent[1]], [0.2, Math.min(muted, 0.03), hue], 5.5, "darker"),
  ];
  const tinted = tintOf(main);
  const onTinted = onTint(tinted, main);
  const secondTint = tintOf(other);
  const boldHero = hexOf([0.42, Math.min(chroma, 0.09), hue]);
  const [secondLightness, secondChroma, secondHue] = other;

  return {
    "--bg": ground,
    "--surface": surface,
    "--recessed": recessed,
    "--line": [onPaper(light.line, 0.006), onPaper(dark.line, 0.014, 0.05)],
    "--field": [onPaper(light.field, 0, 0.012), recessed[1]],
    "--ink": ink,
    "--ink-2": readable([0.5, Math.min(muted, 0.03), 4.8], [0.74, Math.min(muted, 0.02), 4.8]),
    "--accent": accent,
    "--on-accent": onAccent,
    "--tint": tinted,
    "--on-tint": onTinted,
    "--hero": paper === "bold" ? [accent[0], boldHero] : tinted,
    "--on-hero":
      paper === "bold"
        ? [onAccent[0], readableOn([boldHero], [0.93, Math.min(chroma, 0.05), hue], 6, "lighter")]
        : onTinted,
    "--second": [
      hexOf([Math.min(Math.max(secondLightness, 0.55), 0.8), secondChroma, secondHue]),
      hexOf([
        Math.min(Math.max(secondLightness, 0.65), 0.82),
        Math.min(secondChroma, 0.16),
        secondHue,
      ]),
    ],
    "--second-tint": secondTint,
    "--on-second": onTint(secondTint, other),
    "--danger": readable([0.52, 0.17, 4.6], [0.75, 0.12, 4.6], dangerHue),
  } satisfies Record<`--${string}`, Pair>;
};
