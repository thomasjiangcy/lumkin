import type { Drawing } from "#appearance/drawing.ts";

export const svg = (shapes: string, attributes = "") =>
  `<svg viewBox='-4 -4 32 32'${attributes}>${shapes}</svg>`;

export const straw = {
  name: "straw hat",
  place: "head",
  svg: svg(
    "<path d='M7.6 13.2C7.6 9.6 8.6 8.6 12 8.6S16.4 9.6 16.4 13.2Z' fill='#d9a441'/><path d='M7.5 11.6H16.5V13.4H7.5Z' fill='#a8573c'/><ellipse cx='12' cy='13.5' rx='9' ry='1.35' fill='#d9a441'/>",
  ),
} satisfies Drawing;

export const sunglasses = {
  name: "sunglasses",
  place: "eyes",
  svg: svg(
    "<path d='M5.7 16.9H18.3' stroke='#2b3140' stroke-width='.7'/><path d='M7.3 16.4H11.6V18.2Q11.6 20 9.7 20Q7.7 20 7.3 18Z' fill='#2b3140'/><path d='M12.4 16.4H16.7V18Q16.3 20 14.3 20Q12.4 20 12.4 18.2Z' fill='#2b3140'/>",
  ),
} satisfies Drawing;

export const wings = {
  name: "wings",
  place: "behind",
  svg: svg(
    "<path d='M9 15L-3 7L-2 17L9 19Z' fill='#ffffff' stroke='#7f93bd' stroke-width='1'/><path d='M15 15L27 7L26 17L15 19Z' fill='#ffffff' stroke='#7f93bd' stroke-width='1'/>",
  ),
} satisfies Drawing;

export const stripes = {
  name: "stripes",
  place: "markings",
  svg: svg("<path d='M4 14H10M14 14H20M4 20H9M15 20H20' stroke='#3b2a25' stroke-width='1.2'/>"),
} satisfies Drawing;
