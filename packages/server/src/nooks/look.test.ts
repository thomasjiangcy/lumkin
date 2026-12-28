import { expect, it } from "@effect/vitest";
import { Effect, Random, Result } from "effect";

import { apart, contrast, hexOf, lchOf } from "./colours.ts";
import { offerLook, readLook } from "./look.ts";
import { paletteOf } from "./palette.ts";

const readable = [
  ["--ink", "--bg", 7],
  ["--ink", "--surface", 7],
  ["--ink", "--recessed", 7],
  ["--ink", "--field", 7],
  ["--ink-2", "--bg", 4.5],
  ["--ink-2", "--surface", 4.5],
  ["--ink-2", "--recessed", 4.5],
  ["--ink-2", "--field", 4.5],
  ["--accent", "--bg", 4.5],
  ["--accent", "--surface", 4.5],
  ["--on-accent", "--accent", 4.5],
  ["--on-tint", "--tint", 4.5],
  ["--on-second", "--second-tint", 4.5],
  ["--on-hero", "--hero", 4.5],
  ["--danger", "--surface", 4.5],
] as const;

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);

it("can be read with any colour, on any paper, in the light and in the dark", () => {
  const palettes = (["plain", "tinted", "bold"] as const).flatMap((paper) =>
    range(0.1, 0.95, 0.12).flatMap((lightness) =>
      range(0, 0.3, 0.06).flatMap((chroma) =>
        range(0, 6.2, 0.5).map((hue) => ({ colour: hexOf([lightness, chroma, hue]), paper })),
      ),
    ),
  );
  const unreadable = palettes.flatMap((chosen) => {
    const palette = paletteOf(chosen);

    return readable.flatMap(([text, ground, least]) =>
      ([0, 1] as const)
        .map((mode) => contrast(palette[text][mode], palette[ground][mode]))
        .filter((ratio) => ratio < least)
        .map((ratio) => `${text} on ${ground}, ${chosen.colour} ${chosen.paper}: ${ratio}`),
    );
  });

  expect(palettes.length).toBeGreaterThan(1800);
  expect(unreadable).toEqual([]);
});

it("reads and writes the same colour", () => {
  for (const colour of ["#2f6b4f", "#ff0000", "#000000", "#ffffff", "#123456"]) {
    expect(hexOf(lchOf(colour))).toBe(colour);
  }
});

it.live("offers every choice about as often, and always three colours far apart", () =>
  Effect.gen(function* () {
    const offers = yield* Effect.forEach(Array.from({ length: 2000 }), () => offerLook([]));
    const evenly = (chosen: ReadonlyArray<string>, names: ReadonlyArray<string>) => {
      const times = names.map((name) => chosen.filter((each) => each === name).length);

      return Math.min(...times) / Math.max(...times);
    };
    const types = offers.flatMap(({ type }) => type);

    for (const { colours, type, paper, corners } of offers) {
      expect([colours.length, type.length, paper.length, corners.length]).toEqual([3, 2, 2, 2]);
    }
    expect(new Set(offers.flatMap(({ colours }) => colours)).size).toBe(10);
    for (const [chosen, names] of [
      [offers.flatMap(({ paper }) => paper), ["plain", "tinted", "bold"]],
      [offers.flatMap(({ corners }) => corners), ["soft", "round", "sharp"]],
      [types, ["bookish", "heritage"]],
      [types, ["clean", "friendly", "precise", "bold", "sporty", "playful"]],
    ] as const) {
      expect(evenly(chosen, names), names.join(", ")).toBeGreaterThan(0.8);
    }
  }).pipe(Random.withSeed("offers")),
);

it.live("doesn't offer the colours your other nooks have", () =>
  Effect.gen(function* () {
    const green = "#2f8b4f";
    const [, , hue] = lchOf(green);
    const offers = yield* Effect.forEach(Array.from({ length: 200 }), () => offerLook([green]));

    expect(apart((hue * 180) / Math.PI, 148)).toBeLessThan(25);
    expect(offers.flatMap(({ colours }) => colours)).not.toContain("leaf green");
  }),
);

const chosen = {
  subject: "The herbs on the balcony",
  signature: "A pot per plant",
  avoid: "Leaves everywhere",
  colour: "#2f8b4f",
  paper: "tinted",
  type: "heritage",
  corners: "soft",
};
const offer = {
  colours: ["leaf green", "plum"],
  type: ["clean", "bold"],
  paper: ["plain", "bold"],
  corners: ["round", "sharp"],
} as const;

const problem = (look: object, offered?: typeof offer) =>
  Result.match(readLook(JSON.stringify(look), offered), {
    onSuccess: () => "",
    onFailure: (why) => why,
  });

it("only takes what was offered, unless the person said how it should look", () => {
  const offered = { ...chosen, paper: "bold", type: "bold", corners: "round" };

  expect(problem(offered, offer)).toBe("");
  expect(problem(chosen, offer)).toContain("type should be clean or bold");
  expect(problem(chosen, offer)).toContain("paper should be plain or bold");
  expect(problem(chosen, offer)).toContain("corners should be round or sharp");
  expect(problem({ ...offered, colour: "#2f4f8b" }, offer)).toContain(
    "colour should be leaf green or plum",
  );
  expect(problem({ ...offered, colour: "#777777" }, offer)).toContain("colour should be");
  expect(problem({ ...chosen, asked: "Like an old garden book" }, offer)).toBe("");
  expect(problem(chosen)).toBe("");
});

it("says what's wrong with a look it can't use", () => {
  expect(problem({ ...chosen, colour: "green" })).toContain("like #2f6b4f");
  expect(problem({ ...chosen, signature: "" })).toContain('["signature"]');
  expect(problem({ ...chosen, paper: "shiny" })).toContain('["paper"]');
  expect(Result.isFailure(readLook("{"))).toBe(true);
});
