import { Config } from "effect";

export const host = Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1"));

export const port = Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000));
