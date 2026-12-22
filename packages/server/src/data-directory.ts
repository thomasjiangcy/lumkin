import { Config } from "effect";

export const dataDirectory = Config.NonEmptyString("LUMKIN_DATA_DIR").pipe(
  Config.withDefault(".lumkin"),
);
