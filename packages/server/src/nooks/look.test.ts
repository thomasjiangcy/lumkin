import { readFileSync } from "node:fs";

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
  ["--danger", "--bg", 4.5],
  ["--danger", "--recessed", 4.5],
  ["--accent", "--recessed", 4.5],
  ["--accent", "--tint", 3],
  ["--bg", "--ink", 7],
] as const;

const css = readFileSync(new URL("../../../nook/src/base.css", import.meta.url), "utf8");
const checkbox = Number(/var\(--ink-2\) (\d+)%, transparent/.exec(css)?.[1]) / 100;

const mixed = (over: string, under: string, amount: number) =>
  `#${[1, 3, 5]
    .map((at) => {
      const [top = 0, bottom = 0] = [over, under].map((hex) =>
        Number.parseInt(hex.slice(at, at + 2), 16),
      );

      return Math.round(top * amount + bottom * (1 - amount))
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);

it("can be read with any colour, on any paper, in the light and in the dark", () => {
  const palettes = (["plain", "tinted", "bold"] as const).flatMap((paper) =>
    range(0.1, 0.95, 0.12).flatMap((lightness) =>
      range(0, 0.3, 0.06).flatMap((chroma) =>
        range(0, 6.2, 0.5).map((hue) => ({
          colour: hexOf([lightness, chroma, hue]),
          second: hexOf([1 - lightness, 0.3 - chroma, hue + 2]),
          paper,
        })),
      ),
    ),
  );
  const unreadable = palettes.flatMap((chosen) => {
    const palette = paletteOf(chosen);

    return ([0, 1] as const).flatMap((mode) => {
      const ratios = [
        ...readable.map(
          ([text, ground, least]) =>
            [
              `${text} on ${ground}`,
              contrast(palette[text][mode], palette[ground][mode]),
              least,
            ] as const,
        ),
        ...(["--bg", "--surface"] as const).map((ground) => {
          const box = mixed(palette["--ink-2"][mode], palette[ground][mode], checkbox);

          return [`checkbox on ${ground}`, contrast(box, palette[ground][mode]), 3] as const;
        }),
      ];

      return ratios.flatMap(([pair, ratio, least]) =>
        ratio < least ? [`${pair}, ${chosen.colour} ${chosen.paper}: ${ratio}`] : [],
      );
    });
  });

  expect(palettes.length).toBeGreaterThan(1800);
  expect(unreadable).toEqual([]);
});

it("reads and writes the same colour", () => {
  for (const colour of ["#2f6b4f", "#ff0000", "#000000", "#ffffff", "#123456"]) {
    expect(hexOf(lchOf(colour))).toBe(colour);
  }
});

const hueOfName = {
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

const degrees = (colour: string) => ((lchOf(colour)[2] * 180) / Math.PI + 360) % 360;

const closest = (colours: ReadonlyArray<keyof typeof hueOfName>) =>
  Math.min(
    ...colours.flatMap((one, index) =>
      colours.slice(index + 1).map((other) => apart(hueOfName[one], hueOfName[other])),
    ),
  );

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
      expect(closest(colours)).toBeGreaterThanOrEqual(60);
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

it.live("offers what's free for as long as anything is", () =>
  Effect.gen(function* () {
    const taken: Array<string> = [];

    for (const free of [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]) {
      const { colours } = yield* offerLook(taken);
      const [next] = colours.filter((name) =>
        taken.every((colour) => apart(hueOfName[name], degrees(colour)) > 5),
      );

      expect(colours.length).toBe(3);
      expect(closest(colours)).toBeGreaterThanOrEqual(60);
      expect(next !== undefined, `${free} free`).toBe(free > 0);
      if (next !== undefined) {
        taken.push(hexOf([0.55, 0.12, (hueOfName[next] * Math.PI) / 180]));
      }
    }
  }).pipe(Random.withSeed("many")),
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
    "colour #2f4f8b looks cornflower. It should be leaf green (such as #",
  );
  expect(problem({ ...offered, colour: "#777777" }, offer)).toContain("looks too grey");
  expect(problem({ ...offered, colour: hexOf([0.55, 0.12, 2.9]) }, offer)).toContain("sea green");
  expect(problem({ ...offered, colour: hexOf([0.55, 0.12, 2.8]) }, offer)).toBe("");
  expect(problem({ ...chosen, asked: "Like an old garden book" }, offer)).toBe("");
  expect(problem(chosen)).toBe("");
});

it("says what's wrong with a look it can't use", () => {
  expect(problem({ ...chosen, colour: "green" })).toContain("like #2f6b4f");
  expect(problem({ ...chosen, signature: "" })).toContain('["signature"]');
  expect(problem({ ...chosen, paper: "shiny" })).toContain('["paper"]');
  expect(problem({ ...chosen, secondary: "#2f8b4f" })).toContain('["secondary"]');
  expect(Result.isFailure(readLook("{"))).toBe(true);
});
