type Value = string | number | null;

type OfType<T, S> = T extends "string"
  ? string
  : T extends "number" | "integer"
    ? number
    : T extends "boolean"
      ? boolean
      : T extends "null"
        ? null
        : T extends "array"
          ? S extends { items: infer Item }
            ? OfSchema<Item>[]
            : unknown[]
          : T extends "object"
            ? S extends { properties: infer Properties }
              ? OfProperties<
                  Properties,
                  S extends { required: readonly (infer Name)[] } ? Name : never
                >
              : Record<string, never>
            : unknown;

type OfProperties<P, Required> = {
  [K in keyof P as K extends Required ? K : never]: OfSchema<P[K]>;
} & {
  [K in keyof P as K extends Required ? never : K]?: OfSchema<P[K]>;
};

type OfSchema<S> = S extends { enum: readonly (infer Choice)[] }
  ? Choice
  : S extends { type: readonly (infer T)[] }
    ? OfType<T, S>
    : S extends { type: infer T }
      ? OfType<T, S>
      : unknown;

interface Db {
  all<const S extends keyof Statements>(
    sql: S,
    ...values: Statements[S]["values"]
  ): Statements[S]["row"][];
  run<const S extends keyof Statements>(
    sql: S,
    ...values: Statements[S]["values"]
  ): { changes: number; lastId: number };
}

interface Context {
  db: Db;
  today: string;
  caller: { id: string; through: "page" | "lumkin" | "schedule" };
}

interface NookFunction<Input, Output> {
  kind: "query" | "mutation";
  input: Input;
  output: Output;
}

type Make = <const S extends { type: "object" }, Output>(
  spec: { description: string; input: S },
  run: (input: OfSchema<S>, context: Context) => Output,
) => NookFunction<OfSchema<S>, Output>;

declare const query: Make;
declare const mutation: Make;
