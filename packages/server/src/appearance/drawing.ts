import { Schema } from "effect";

import { clothesSpace } from "@lumkin/api/flame.ts";

export const places = ["behind", "markings", "neck", "head", "eyes", "beside"] as const;

export const Drawing = Schema.Struct({
  name: Schema.String,
  place: Schema.Literals(places),
  svg: Schema.String,
});

export type Drawing = typeof Drawing.Type;

const longest = 20_000;
const viewBox = `${clothesSpace.from} ${clothesSpace.from} ${clothesSpace.size} ${clothesSpace.size}`;
const root = /^\s*<svg\b([^>]*[^/>])>([\s\S]*)<\/svg>\s*$/i;
const notShapes = /<\s*(?:\w+:)?(text|image|foreignObject|script|style|a)\b/i;
const sizing = /\s(?:viewBox|width|height|x|y|xmlns(?::\w+)?)\s*=\s*(?:"[^"]*"|'[^']*')/gi;

export type Shapes = { readonly shapes: string } | { readonly problem: string };

export const shapesIn = ({ name, svg }: Drawing): Shapes => {
  if (svg.length > longest) {
    return { problem: `${name}: use up to 20,000 characters. A few simple shapes are enough.` };
  }
  const [, attributes, inside] = root.exec(svg) ?? [];

  if (attributes === undefined || inside === undefined) {
    return { problem: `${name}: svg has to be one whole <svg>…</svg>.` };
  }
  const [, space] = /\sviewBox\s*=\s*["']([^"']*)["']/i.exec(attributes) ?? [];

  if (
    space
      ?.trim()
      .split(/[\s,]+/)
      .join(" ") !== viewBox
  ) {
    return { problem: `${name}: the viewBox has to be "${viewBox}".` };
  }
  const [, other] = notShapes.exec(inside) ?? [];

  return other === undefined
    ? { shapes: `<g${attributes.replaceAll(sizing, "")}>${inside}</g>` }
    : { problem: `${name}: draw with shapes only, without <${other}>.` };
};
