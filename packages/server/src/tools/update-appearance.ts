import { Effect, Schema } from "effect";

import {
  type Chosen,
  updateAppearance as change,
  type Kept,
  listed,
  readChosen,
  readDrawings,
} from "#appearance/appearance.ts";
import { Drawing, places } from "#appearance/drawing.ts";
import { dress } from "#appearance/dressing.ts";
import { readSkill } from "#skills/skills.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const longest = 24;
const longestDrawingName = 40;
const mostWorn = 6;
const isColour = Schema.is(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i)));
const isOneLine = (name: string) => !/\p{Cc}|\p{Zl}|\p{Zp}/u.test(name);

const looking = ({ name, colour, wearing }: Chosen, drawings: ReadonlyArray<Kept>) =>
  `${name ?? "Lumkin"}, in ${colour ?? "the usual coral"}, wearing ${listed(wearing, drawings) || "nothing"}`;

export const readAppearance = makeTool({
  name: "appearance__read",
  description:
    "Reads how to draw what you wear, what you have on now as SVG, and everything you've drawn before. Read it before you draw or change something you wear, or put something back on.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  run: () =>
    Effect.gen(function* () {
      const guide = yield* readSkill("drawing-yourself");
      const chosen = yield* readChosen();
      const drawings = yield* readDrawings();
      const on = drawings.filter(({ seq }) => chosen.wearing.includes(seq));
      const off = drawings.filter(({ seq }) => !chosen.wearing.includes(seq));

      return text(
        [
          guide.trim(),
          "# You now",
          `You're ${looking(chosen, drawings)}.`,
          ...on.map(({ seq, name, place, svg }) => `${name} (${seq}), ${place}: ${svg}`),
          ...(off.length === 0
            ? []
            : [
                `Drawn before, and not on: ${off.map(({ seq, name }) => `${name} (${seq})`).join(", ")}.`,
              ]),
        ].join("\n\n"),
      );
    }).pipe(Effect.orDie),
});

export const updateAppearance = makeTool({
  name: "appearance__update",
  description:
    "Changes your own name, the colour of your flame, or what you wear, when the owner asks. You can draw anything they think of, such as sunglasses, a hat, stripes or wings: read appearance__read first. They see it at once at the top of their page, so there's no need to ask first. Pass only what changes. It says what you were before, so you can go back when they ask.",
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
    wear: Schema.optionalKey(
      Schema.Array(Schema.Int).annotate({
        description:
          "The numbers of the drawings you already have that are on afterwards. Leave out the ones to take off; an empty list takes everything off. Without this, what's on stays on.",
      }),
    ),
    draw: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          name: Schema.Trim.check(
            Schema.isNonEmpty(),
            Schema.isMaxLength(longestDrawingName),
          ).annotate({ description: "What it is, in a word or two, like straw hat." }),
          place: Schema.Literals(places),
          svg: Drawing.fields.svg.annotate({ description: "The drawing, as one whole <svg>." }),
        }),
      ).annotate({
        description:
          "New drawings, which you put on as well. To change one that's on, draw it again and leave the old one out of wear.",
      }),
    ),
  }),
  replay: "safe",
  run: ({ name, colour, wear, draw = [] }) =>
    Effect.gen(function* () {
      const dresses = wear !== undefined || draw.length > 0;

      if (name === undefined && colour === undefined && !dresses) {
        return yield* new ToolFailed({ message: "Pass a name, a colour, or what to wear." });
      }
      if (![name ?? "", ...draw.map((drawing) => drawing.name)].every(isOneLine)) {
        return yield* new ToolFailed({ message: "A name is one line of ordinary text." });
      }
      if (colour !== undefined && colour !== "" && !isColour(colour)) {
        return yield* new ToolFailed({
          message: `Colours are written like #3f8f5b, not ${JSON.stringify(colour)}.`,
        });
      }
      const known = yield* Effect.orDie(readDrawings());
      const wearing = wear ?? (yield* Effect.orDie(readChosen())).wearing;
      const missing = wearing.filter((seq) => !known.some((drawing) => drawing.seq === seq));

      if (missing.length > 0) {
        return yield* new ToolFailed({
          message: `You have no drawing ${missing.join(" or ")}. appearance__read lists them.`,
        });
      }
      const on = [
        ...wearing.flatMap((seq) => known.filter((drawing) => drawing.seq === seq)),
        ...draw,
      ];

      if (on.length > mostWorn) {
        return yield* new ToolFailed({
          message: `You can wear ${mostWorn} things at once, and that would be ${on.length}.`,
        });
      }
      const worn =
        !dresses || on.length === 0
          ? null
          : yield* dress(on).pipe(
              Effect.catchTag("CantWear", ({ message }) => new ToolFailed({ message })),
              Effect.catchIf(
                (error) => error._tag !== "ToolFailed",
                (error) => Effect.die(error),
              ),
            );

      const { before, after } = yield* Effect.orDie(
        change(
          {
            ...(name === undefined ? {} : { name: name || null }),
            ...(colour === undefined ? {} : { colour: colour.toLowerCase() || null }),
            ...(dresses ? { wearing, worn } : {}),
          },
          draw,
        ),
      );
      const drawings = yield* Effect.orDie(readDrawings());

      return text(`You're now ${looking(after, drawings)}. Before: ${looking(before, drawings)}.`);
    }),
});
