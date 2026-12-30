import type { Paragraph } from "@lumkin/words/emails.ts";

import type { Card } from "#external/card.ts";
import type { Letter } from "#external/letters.ts";
import { bold, fitting, parts, quoted, roomBesideButtons } from "./format.ts";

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

const said = (all: ReadonlyArray<Paragraph>) =>
  all.map(({ pieces }) => pieces.map(({ text }) => text).join(""));

const titled = (title: string, ...under: ReadonlyArray<string>) =>
  [bold(title), ...under].filter(Boolean).join("\n");

const shownIn = ({ shown }: Letter["body"]) =>
  shown === null
    ? ""
    : quoted(
        paragraphs(
          titled(shown.title ?? "", lines(shown.when), lines(shown.under)),
          ...said(shown.paragraphs),
        ),
      );

const bodyOf = (card: Letter["body"]) =>
  paragraphs(
    lines(card.lines),
    titled(card.title.text, lines(card.when), lines(card.under)),
    card.guests.map(({ name, email }) => (name === "" ? email : `${name}, ${email}`)).join("\n"),
    card.alsoTold ?? "",
    ...said(card.paragraphs),
    shownIn(card),
  );

const endingOf = ({ ending }: Letter) =>
  typeof ending === "string"
    ? ending
    : paragraphs(bold(ending.title), ...parts(ending.message).map(({ text }) => text));

const cut = (text: string) =>
  text.length <= roomBesideButtons ? text : `${text.slice(0, roomBesideButtons - 1).trimEnd()}…`;

export const letterMessages = (letter: Letter): ReadonlyArray<Drawing> => {
  const { buttons } = letter;
  const whole = bodyOf(letter.body);
  const body = letter.short ? cut(whole) : whole;
  const ending = endingOf(letter);
  const about =
    letter.body.shown === null ? bold(letter.body.title.text) : cut(shownIn(letter.body));
  const short = { text: paragraphs(about, ending), buttons };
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
