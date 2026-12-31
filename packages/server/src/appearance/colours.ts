import type { Colours } from "@lumkin/api/appearance.ts";
import { hexOf, lchOf } from "#colours.ts";

const greyish = 0.03;
const turn = 2 * Math.PI;
const yellow = turn / 4;
const mostWarmer = (28 / 360) * turn;

const between = (least: number, value: number, most: number) =>
  Math.min(most, Math.max(least, value));

const towardsYellow = (hue: number) => {
  const away = ((((yellow - hue + turn / 2) % turn) + turn) % turn) - turn / 2;

  return hue + between(-mostWarmer, away, mostWarmer);
};

export const coloursFrom = (hex: string): Colours => {
  const [lightness, chroma, hue] = lchOf(hex);
  const body = between(0.45, lightness, 0.72);
  const strength = Math.min(chroma, 0.17);
  const warm = chroma < greyish ? hue : towardsYellow(hue);

  return {
    flame: {
      light: hexOf([body, strength, hue]),
      dark: hexOf([between(0.62, body + 0.1, 0.8), strength * 0.9, hue]),
    },
    heart: {
      light: hexOf([0.88, Math.min(strength * 0.6, 0.09), warm]),
      dark: hexOf([0.92, Math.min(strength * 0.5, 0.07), warm]),
    },
    eye: {
      light: hexOf([0.29, Math.min(strength, 0.04), hue]),
      dark: hexOf([0.24, Math.min(strength, 0.03), hue]),
    },
    tint: {
      light: hexOf([0.91, Math.min(strength, 0.03), hue]),
      dark: hexOf([0.43, Math.min(strength, 0.03), hue]),
    },
  };
};
