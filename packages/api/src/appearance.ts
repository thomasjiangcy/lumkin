import { Schema } from "effect";

const Shades = Schema.Struct({ light: Schema.String, dark: Schema.String });

export const Colours = Schema.Struct({
  flame: Shades,
  heart: Shades,
  eye: Shades,
  tint: Shades,
});

export type Colours = typeof Colours.Type;

export const Worn = Schema.Struct({
  behind: Schema.NullOr(Schema.String),
  markings: Schema.NullOr(Schema.String),
  front: Schema.NullOr(Schema.String),
});

export type Worn = typeof Worn.Type;

export const Appearance = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  colours: Schema.NullOr(Colours),
  worn: Schema.NullOr(Worn),
});

export type Appearance = typeof Appearance.Type;

export const flameStyle = ({ flame, heart, eye, tint }: Colours) => {
  const both = ({ light, dark }: typeof Shades.Type) => `light-dark(${light}, ${dark})`;

  return {
    "--flame": both(flame),
    "--flame-heart": both(heart),
    "--flame-eye": both(eye),
    "--flame-tint": both(tint),
  };
};
