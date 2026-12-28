import { Schema } from "effect";

export const NookFunction = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["query", "mutation"]),
  description: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});

export type NookFunction = typeof NookFunction.Type;

export type Caller = {
  readonly id: string;
  readonly name: string;
  readonly through: "page" | "lumkin" | "schedule";
};
