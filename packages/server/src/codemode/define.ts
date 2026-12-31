import type { CodemodeJsonSchema } from "@earendil-works/pi-codemode";
import { Effect, Schema } from "effect";

import type { Arguments } from "#tools/tool.ts";
import { CallFailed } from "./run.ts";

export const describe = (description: string) => Schema.String.annotate({ description });
export const optional = Schema.optionalKey;

const jsonSchema = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" }).schema;

export interface DefinedTool<R> {
  readonly name: string;
  readonly readOnly: boolean;
  readonly description: string;
  readonly inputSchema: CodemodeJsonSchema;
  readonly outputSchema: CodemodeJsonSchema;
  readonly run: (args: unknown) => Effect.Effect<unknown, CallFailed, R>;
}

export const define = <Input extends Arguments, Output extends Schema.Top, R>(made: {
  readonly name: string;
  readonly readOnly?: boolean;
  readonly description: string;
  readonly input: Input;
  readonly output: Output;
  readonly run: (
    args: Input["Type"],
  ) => Effect.Effect<Output["Type"], { readonly message: string }, R>;
}) => ({
  name: made.name,
  readOnly: made.readOnly === true,
  description: made.description,
  input: made.input,
  inputSchema: jsonSchema(made.input),
  outputSchema: jsonSchema(made.output),
  run: (args: unknown) =>
    Schema.decodeUnknownEffect(made.input, { onExcessProperty: "error" })(args).pipe(
      Effect.mapError(({ message }) => new CallFailed({ message })),
      Effect.flatMap((args) =>
        Effect.mapError(made.run(args), ({ message }) => new CallFailed({ message })),
      ),
    ),
});
