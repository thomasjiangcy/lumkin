import { Effect, Random, Result, Schema, SchemaIssue } from "effect";

import { apart, hexOf, lchOf } from "./colours.ts";
import { type Typeface, typefaces } from "./typefaces.ts";

const Colour = Schema.String.check(
  Schema.isPattern(/^#[0-9a-f]{6}$/i, { message: "Expected a colour like #2f6b4f" }),
);
const papers = ["plain", "tinted", "bold"] as const;
const corners = ["soft", "round", "sharp"] as const;

const Look = Schema.Struct({
  subject: Schema.NonEmptyString,
  signature: Schema.NonEmptyString,
  avoid: Schema.NonEmptyString,
  asked: Schema.optionalKey(Schema.NonEmptyString),
  colour: Colour,
  second: Schema.optionalKey(Colour),
  paper: Schema.Literals(papers),
  type: Schema.Literals(typefaces),
  corners: Schema.Literals(corners),
});

export type Look = typeof Look.Type;

const hues = {
  "berry pink": 5,
  apricot: 55,
  marigold: 85,
  olive: 118,
  "leaf green": 148,
  "sea green": 178,
  "lagoon blue": 220,
  cornflower: 262,
  violet: 295,
  plum: 335,
} as const;

export const Offer = Schema.Struct({
  colours: Schema.Array(Schema.Literals(Object.keys(hues).filter(isHue))),
  type: Schema.Array(Schema.Literals(typefaces)),
  paper: Schema.Array(Schema.Literals(papers)),
  corners: Schema.Array(Schema.Literals(corners)),
});

export type Offer = typeof Offer.Type;
type Hue = keyof typeof hues;

function isHue(name: string): name is Hue {
  return name in hues;
}

const greyish = 0.03;

const hueOf = (hex: string) => {
  const [, chroma, hue] = lchOf(hex);

  return chroma < greyish ? undefined : ((hue * 180) / Math.PI + 360) % 360;
};

const nearest = (hue: number) =>
  Object.keys(hues)
    .filter(isHue)
    .reduce((near, name) => (apart(hues[name], hue) < apart(hues[near], hue) ? name : near));

const example = (name: Hue) =>
  `${name} (such as ${hexOf([0.52, 0.11, (hues[name] * Math.PI) / 180])})`;

const inWords = SchemaIssue.makeFormatterDefault();
const decode = Schema.decodeUnknownResult(Schema.fromJsonString(Look), {
  errors: "all",
  onExcessProperty: "error",
});

const either = (choices: ReadonlyArray<string>) =>
  [choices.slice(0, -1).join(", "), ...choices.slice(-1)].filter(Boolean).join(" or ");

export const readLook = (json: string, offer?: Offer): Result.Result<Look, string> => {
  const read = Result.mapError(decode(json), ({ issue }) => `look.json: ${inWords(issue)}`);

  if (Result.isFailure(read) || offer === undefined || read.success.asked !== undefined) {
    return read;
  }
  const look = read.success;
  const hue = hueOf(look.colour);
  const looks = hue === undefined ? "too grey" : nearest(hue);
  const problems = [
    ...(offer.colours.some((name) => name === looks)
      ? []
      : [
          `colour ${look.colour} looks ${looks}. It should be ${either(offer.colours.map(example))}. Something in the subject has one of them`,
        ]),
    ...(["type", "paper", "corners"] as const).flatMap((key) =>
      offer[key].some((choice) => choice === look[key])
        ? []
        : [`${key} should be ${either(offer[key])}`],
    ),
  ];

  return problems.length === 0 ? read : Result.fail(`look.json: ${problems.join("\n")}`);
};

const some = <A>(many: number, choices: ReadonlyArray<A>) =>
  Effect.map(Random.shuffle(choices), (shuffled) => shuffled.slice(0, many));

const threes = Object.keys(hues)
  .filter(isHue)
  .flatMap((one, index, all) =>
    all
      .slice(index + 1)
      .flatMap((two, next) =>
        all.slice(index + next + 2).map((three) => [one, two, three] as const),
      ),
  )
  .filter(([one, two, three]) =>
    [
      apart(hues[one], hues[two]),
      apart(hues[two], hues[three]),
      apart(hues[one], hues[three]),
    ].every((distance) => distance >= 60),
  );

export const offerLook = Effect.fn("nooks.offerLook")(function* (others: ReadonlyArray<string>) {
  const used = others.flatMap((colour) => hueOf(colour) ?? []);
  const usedIn = (colours: ReadonlyArray<Hue>) =>
    colours.filter((name) =>
      used.some((hue) => apart(hues[name], hue) < 25 || nearest(hue) === name),
    ).length;
  const fewest = Math.min(...threes.map(usedIn));
  const [colours = []] = yield* some(
    1,
    threes.filter((three) => usedIn(three) === fewest),
  );
  const kinds: ReadonlyArray<ReadonlyArray<Typeface>> = [
    ["clean", "friendly", "precise"],
    ["bookish", "heritage"],
    ["bold", "sporty", "playful"],
  ];
  const oneOfEach = yield* Effect.forEach(kinds, (kind) => some(1, kind));

  return {
    colours,
    type: yield* some(2, oneOfEach.flat()),
    paper: yield* some(2, papers),
    corners: yield* some(2, corners),
  } satisfies Offer;
});
