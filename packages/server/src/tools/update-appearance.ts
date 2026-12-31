import { Effect, Schema } from "effect";

import { type Chosen, updateAppearance as change } from "#appearance/appearance.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const longest = 24;
const isColour = Schema.is(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i)));

const looking = ({ name, colour }: Chosen) =>
  `${name ?? "Lumkin"}, in ${colour ?? "the usual coral"}`;

export const updateAppearance = makeTool({
  name: "appearance__update",
  description:
    "Changes your own name or the colour of your flame, when the owner asks. They see it at once at the top of their page, so there's no need to ask first. Pass only what changes. It says what you were before, so you can go back when they ask.",
  parameters: Schema.Struct({
    name: Schema.optionalKey(
      Schema.Trim.check(Schema.isMaxLength(longest)).annotate({
        description: "What to call you from now on, or empty to be Lumkin again.",
      }),
    ),
    colour: Schema.optionalKey(
      Schema.Trim.annotate({
        description:
          "Your flame's main colour, like #3f8f5b, or empty for the usual coral. The other shades are worked out from it, and very light or dark ones are brought in enough to be seen.",
      }),
    ),
  }),
  replay: "safe",
  run: ({ name, colour }) =>
    Effect.gen(function* () {
      if (name === undefined && colour === undefined) {
        return yield* new ToolFailed({ message: "Pass a name, a colour or both." });
      }
      if (name !== undefined && /\p{Cc}|\p{Zl}|\p{Zp}/u.test(name)) {
        return yield* new ToolFailed({ message: "A name is one line of ordinary text." });
      }
      if (colour !== undefined && colour !== "" && !isColour(colour)) {
        return yield* new ToolFailed({
          message: `Colours are written like #3f8f5b, not ${JSON.stringify(colour)}.`,
        });
      }

      const { before, after } = yield* Effect.orDie(
        change({
          ...(name === undefined ? {} : { name: name || null }),
          ...(colour === undefined ? {} : { colour: colour.toLowerCase() || null }),
        }),
      );

      return text(`You're now ${looking(after)}. Before: ${looking(before)}.`);
    }),
});
