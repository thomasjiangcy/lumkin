import { Schema } from "effect";

export const Id = Schema.String.check(Schema.isUUID());
