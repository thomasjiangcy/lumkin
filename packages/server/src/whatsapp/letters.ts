import type { Card } from "#external/card.ts";
import type { Letter } from "#external/letters.ts";
import { bold, fitting, parts } from "./format.ts";

const roomBesideButtons = 1000;

export interface Drawn {
  readonly text: string;
  readonly buttons: Card["buttons"];
}

export interface Drawing {
  readonly looks: string;
  readonly first: Drawn;
  readonly again: Drawn;
}

const paragraphs = (...all: ReadonlyArray<string>) =>
  all.filter((each) => each !== "").join("\n\n");

const lines = (all: ReadonlyArray<{ readonly text: string }>) =>
  all.map(({ text }) => text).join("\n");

const bodyOf = ({
  lines: head,
  title,
  under,
  guests,
  alsoTold,
  paragraphs: said,
}: Letter["body"]) =>
  paragraphs(
    lines(head),
    [bold(title.text), lines(under)].filter(Boolean).join("\n"),
    guests.map(({ name, email }) => (name === "" ? email : `${name}, ${email}`)).join("\n"),
    alsoTold ?? "",
    ...said.map(({ pieces }) => pieces.map(({ text }) => text).join("")),
  );

const endingOf = ({ ending }: Letter) =>
  typeof ending === "string" ? ending : paragraphs(bold(ending.title), ...parts(ending.message));

const cut = (text: string) =>
  text.length <= roomBesideButtons ? text : `${text.slice(0, roomBesideButtons).trimEnd()}…`;

export const letterMessages = (letter: Letter): ReadonlyArray<Drawing> => {
  const { buttons } = letter;
  const whole = bodyOf(letter.body);
  const body = letter.short ? cut(whole) : whole;
  const ending = endingOf(letter);
  const short = { text: paragraphs(bold(letter.body.title.text), ending), buttons };
  const looks = JSON.stringify([body, ending]);

  if (body.length <= roomBesideButtons) {
    const first = { text: paragraphs(body, ending), buttons };

    return [{ looks, first, again: ending === "" ? first : short }];
  }
  return [
    ...fitting(body).map((text) => {
      const drawn = { text, buttons: [] };

      return { looks: text, first: drawn, again: drawn };
    }),
    { looks, first: short, again: short },
  ];
};
