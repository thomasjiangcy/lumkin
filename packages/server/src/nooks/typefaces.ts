type Face = { readonly family: string; readonly weight: string; readonly file: string };

type Pairing = {
  readonly head: string;
  readonly body: string;
  readonly weight: number;
  readonly spacing: string;
  readonly faces: ReadonlyArray<Face>;
};

const variable = (family: string, name: string): Face => ({
  family,
  weight: "200 900",
  file: `${name}-latin-wght-normal.woff2`,
});
const single = (family: string, name: string, weight: number): Face => ({
  family,
  weight: String(weight),
  file: `${name}-latin-${weight}-normal.woff2`,
});

const instrument = variable("Instrument Sans", "instrument-sans");
const figtree = variable("Figtree", "figtree");
const nunito = variable("Nunito", "nunito");

export const typefaces = [
  "clean",
  "friendly",
  "precise",
  "bookish",
  "heritage",
  "bold",
  "sporty",
  "playful",
] as const;

export type Typeface = (typeof typefaces)[number];

export const pairings: Record<Typeface, Pairing> = {
  clean: {
    head: "Instrument Sans",
    body: "Instrument Sans",
    weight: 650,
    spacing: "-.02em",
    faces: [instrument],
  },
  friendly: {
    head: "Nunito",
    body: "Nunito",
    weight: 800,
    spacing: "-.01em",
    faces: [nunito],
  },
  precise: {
    head: "JetBrains Mono",
    body: "Figtree",
    weight: 600,
    spacing: "-.04em",
    faces: [variable("JetBrains Mono", "jetbrains-mono"), figtree],
  },
  bookish: {
    head: "Newsreader",
    body: "Instrument Sans",
    weight: 550,
    spacing: "-.015em",
    faces: [variable("Newsreader", "newsreader"), instrument],
  },
  heritage: {
    head: "Young Serif",
    body: "Figtree",
    weight: 400,
    spacing: "-.01em",
    faces: [single("Young Serif", "young-serif", 400), figtree],
  },
  bold: {
    head: "Bricolage Grotesque",
    body: "Instrument Sans",
    weight: 750,
    spacing: "-.02em",
    faces: [variable("Bricolage Grotesque", "bricolage-grotesque"), instrument],
  },
  sporty: {
    head: "Barlow Condensed",
    body: "Figtree",
    weight: 700,
    spacing: "0",
    faces: [
      single("Barlow Condensed", "barlow-condensed", 600),
      single("Barlow Condensed", "barlow-condensed", 700),
      figtree,
    ],
  },
  playful: {
    head: "Fredoka",
    body: "Nunito",
    weight: 600,
    spacing: "0",
    faces: [variable("Fredoka", "fredoka"), nunito],
  },
};
