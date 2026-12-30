import type { Shown } from "@lumkin/words/cards.ts";

import type { Card } from "#telegram/telegram.ts";
import { lines } from "#external/format.ts";
import type { Letter } from "#external/letters.ts";
import { buttonsIn } from "./drawn.ts";
import { escape, limit, pack, type Part, parts } from "./format.ts";

type Line = Parameters<typeof marked>[0][number];

const roomForLetter = 3000;

interface Piece extends Part {
  readonly between: string;
  readonly quoted: boolean;
}

const marked = (pieces: ReadonlyArray<{ readonly text: string; readonly changed: boolean }>) => ({
  html: pieces
    .map(({ text, changed }) => (changed ? `<u>${escape(text)}</u>` : escape(text)))
    .join(""),
  plain: pieces.map(({ text }) => text).join(""),
});

const sizeOf = ({ plain }: Part) => escape(plain).length;

const fitting = (part: Part): ReadonlyArray<Part> =>
  sizeOf(part) <= roomForLetter
    ? [part]
    : pack(
        lines(part.plain).map((line) => ({ html: escape(line), plain: line })),
        "\n",
        roomForLetter,
      );

const shownPieces = ({ title, when, under, paragraphs }: Shown): ReadonlyArray<Piece> => [
  ...(title === null
    ? []
    : fitting({ html: `<b>${escape(title)}</b>`, plain: title }).map((part) => ({
        ...part,
        between: "\n\n",
        quoted: true,
      }))),
  ...[...when, ...under]
    .flatMap((line) => fitting(marked([line])))
    .map((part) => ({ ...part, between: "\n", quoted: true })),
  ...paragraphs
    .flatMap(({ pieces }) => fitting(marked(pieces)))
    .map((part) => ({ ...part, between: "\n\n", quoted: true })),
];

const piecesOf = (card: Letter["body"]): ReadonlyArray<Piece> => {
  const guests = card.guests.map(({ name, email, changed }) => ({
    text: name === "" ? email : `${name}, ${email}`,
    changed,
  }));
  const together = (each: ReadonlyArray<Line>) =>
    each
      .flatMap((line) => fitting(marked([line])))
      .map((part, index) => ({ ...part, between: index === 0 ? "\n\n" : "\n", quoted: false }));

  return [
    ...together(card.lines),
    ...fitting({ html: `<b>${marked([card.title]).html}</b>`, plain: card.title.text }).map(
      (part) => ({ ...part, between: "\n\n", quoted: false }),
    ),
    ...together([...card.when, ...card.under]).map((part) => ({ ...part, between: "\n" })),
    ...together(guests),
    ...together(card.alsoTold === null ? [] : [{ text: card.alsoTold, changed: false }]),
    ...card.paragraphs
      .flatMap(({ pieces }) => fitting(marked(pieces)))
      .map((part) => ({ ...part, between: "\n\n", quoted: true })),
    ...(card.shown === null ? [] : shownPieces(card.shown)),
  ];
};

const messagesOf = (pieces: ReadonlyArray<Piece>) => {
  const messages: Array<Array<Piece>> = [];
  let size = 0;

  for (const piece of pieces) {
    const last = messages.at(-1);
    const added = piece.between.length + sizeOf(piece);

    if (last === undefined || size + added > roomForLetter) {
      messages.push([piece]);
      size = added;
    } else {
      last.push(piece);
      size += added;
    }
  }
  return messages;
};

const inOne = ([first = [], ...more]: ReadonlyArray<ReadonlyArray<Piece>>) => [
  more.length === 0
    ? first
    : [...first, { html: "…", plain: "…", between: "\n\n", quoted: first.at(-1)?.quoted === true }],
];

const joined = (pieces: ReadonlyArray<Piece>, kind: "html" | "plain") =>
  pieces.map((piece, index) => `${index === 0 ? "" : piece.between}${piece[kind]}`).join("");

const drawn = (pieces: ReadonlyArray<Piece>, folded: boolean): Part => {
  const head = pieces.filter(({ quoted }) => !quoted);
  const body = pieces.filter(({ quoted }) => quoted);
  const quote = `<blockquote${folded ? " expandable" : ""}>${joined(body, "html")}</blockquote>`;

  return {
    html: [joined(head, "html"), body.length === 0 ? "" : quote].filter(Boolean).join("\n\n"),
    plain: joined(pieces, "plain"),
  };
};

const endingOf = ({ ending }: Letter): Part => {
  if (typeof ending === "string") {
    return { html: escape(ending), plain: ending };
  }
  const [asked, ...more] = parts(ending.message, [], [], roomForLetter);
  const cut = more.length === 0 ? "" : "…";

  return {
    html: [`<b>${escape(ending.title)}</b>`, `${asked?.html ?? ""}${cut}`]
      .filter(Boolean)
      .join("\n\n"),
    plain: [ending.title, `${asked?.plain ?? ""}${cut}`].filter(Boolean).join("\n\n"),
  };
};

type Drawn = Omit<Card, "chat_id">;

export interface Message {
  readonly card: Drawn;
  readonly instead: Drawn;
}

export const letterMessages = (letter: Letter): ReadonlyArray<Message> => {
  const ending = endingOf(letter);
  const all = messagesOf(piecesOf(letter.body));
  const messages = letter.short ? inOne(all) : all;

  return messages.map((pieces, index) => {
    const isLast = index === messages.length - 1;
    const part = drawn(pieces, letter.folded);
    const whole = {
      html: `${part.html}\n\n${ending.html}`,
      plain: `${part.plain}\n\n${ending.plain}`,
    };
    const said =
      !isLast || ending.plain === "" ? part : whole.plain.length > limit ? ending : whole;
    const rest = {
      link_preview_options: { is_disabled: true },
      ...(isLast ? buttonsIn(letter.buttons, true) : {}),
    } as const;

    return {
      card: { text: said.html, parse_mode: "HTML", ...rest },
      instead: { text: said.plain, ...rest },
    };
  });
};
