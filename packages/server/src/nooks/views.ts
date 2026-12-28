import { Schema } from "effect";

export const screens = {
  phone: { width: 390, height: 740 },
  "small-phone": { width: 320, height: 600 },
  computer: { width: 1100, height: 720 },
} as const;

export const Step = Schema.Union([
  Schema.Struct({ do: Schema.Literal("tap"), on: Schema.String }),
  Schema.Struct({ do: Schema.Literal("fill"), on: Schema.String, with: Schema.String }),
  Schema.Struct({ do: Schema.Literal("press"), key: Schema.String }),
  Schema.Struct({ do: Schema.Literal("scroll"), to: Schema.Int }),
  Schema.Struct({ do: Schema.Literal("back") }),
]);
export type Step = typeof Step.Type;

export const View = Schema.Struct({
  screen: Schema.Literals(["phone", "small-phone", "computer"]),
  dark: Schema.optionalKey(Schema.Boolean),
  path: Schema.optionalKey(Schema.String),
  steps: Schema.optionalKey(Schema.Array(Step)),
});
export type View = typeof View.Type;
