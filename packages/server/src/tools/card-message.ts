import { Schema } from "effect";

export const cardMessage = Schema.Trim.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1000),
).annotate({
  description:
    "What to tell the owner with the card when they're in a chat app, in a sentence or two: what they get from it, and why now. The buttons are right below it. Lumkin's own page words the card itself.",
});
