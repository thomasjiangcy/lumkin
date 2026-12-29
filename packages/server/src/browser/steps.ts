import { Schema } from "effect";

const Ref = Schema.String.check(
  Schema.isPattern(/^(f\d+)?e\d+$/, { message: "Expected a ref like e12" }),
).annotate({ description: "The ref of what it's for, like e12." });

export const Step = Schema.Union([
  Schema.Struct({ do: Schema.Literal("tap"), on: Ref }),
  Schema.Struct({ do: Schema.Literal("fill"), on: Ref, with: Schema.String }),
  Schema.Struct({ do: Schema.Literal("press"), key: Schema.String }),
  Schema.Struct({ do: Schema.Literal("scroll"), to: Schema.Literals(["down", "up"]) }),
  Schema.Struct({ do: Schema.Literal("back") }),
]);
export type Step = typeof Step.Type;
