import { type Held as HeldSchema, ShareAnswer } from "@lumkin/api/held.ts";
import { Schema } from "effect";
import { cardOf, cardWords, foldedWords, recordChoices } from "@lumkin/words/cards.ts";
import type { Words } from "@lumkin/words/en.ts";
import { type Language, wordsIn } from "@lumkin/words/languages.ts";
import type { Button, Card } from "#connections/telegram.ts";
import { dateLocales } from "#words.ts";
import { escape, limit, lines, pack, type Part, parts } from "./format.ts";

type Held = typeof HeldSchema.Type;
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

const piecesOf = (
  language: Language,
  held: Held,
  before: Held | undefined,
  showFrom: boolean,
): ReadonlyArray<Piece> => {
  const { state } = held;
  const was = state === "waiting" || state === "failed" ? (before?.action ?? null) : null;
  const dates = { locale: dateLocales[language], hourCycle: "h23" } as const;
  const card = cardOf(wordsIn[language], dates, held, was, showFrom);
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
    ...together(card.under).map((part) => ({ ...part, between: "\n" })),
    ...together(guests),
    ...together(card.alsoTold === null ? [] : [{ text: card.alsoTold, changed: false }]),
    ...card.paragraphs
      .flatMap(({ pieces }) => fitting(marked(pieces)))
      .map((part) => ({ ...part, between: "\n\n", quoted: true })),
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
  more.length === 0 ? first : [...first, { html: "…", plain: "…", between: "\n\n", quoted: false }],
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

const settled: ReadonlySet<Held["state"]> = new Set(["done", "dropped", "replaced", "outdated"]);

export const isSettled = ({ state }: Held) => settled.has(state);

const over: ReadonlySet<Held["state"]> = new Set([...settled, "unsure"]);

export const isOver = ({ state }: Held) => over.has(state);

const endingOf = (
  words: Words,
  held: Held,
): Part & { readonly buttons: ReadonlyArray<ReadonlyArray<Button>> } => {
  const { id, state, question, changedAt } = held;
  const own = cardWords(words, held.action);
  const said = (text: string) => ({ html: escape(text), plain: text });
  const discard = { text: own.discard, callback_data: `drop:${id}` };

  const choice = (text: string, answer: typeof ShareAnswer.Type) => ({
    text,
    callback_data: `share:${id}:${answer}`,
  });
  const always =
    held.action.kind === "share" && held.action.record !== null
      ? [[choice(words.buttonsAlwaysAllow, "always")]]
      : [];

  switch (state) {
    case "waiting":
      return {
        ...said(""),
        buttons: [[discard, { text: own.send, callback_data: `send:${id}` }], ...always],
      };
    case "failed":
      return {
        ...said(own.failed),
        buttons: [[discard, { text: own.sendAgain, callback_data: `send:${id}` }], ...always],
      };
    case "going":
      return {
        ...said(own.sending),
        buttons:
          held.answer === null ? [[{ text: words.buttonsUndo, callback_data: `undo:${id}` }]] : [],
      };
    case "asked": {
      if (held.action.kind === "share") {
        const { record, calendar } = recordChoices(words, held.action);

        return {
          ...said(""),
          buttons: [
            [choice(words.buttonsBack, "back"), choice(record, "record")],
            ...(calendar === null ? [] : [[choice(calendar, "calendar")]]),
          ],
        };
      }
      const { title = "", message = "", choices = [] } = question ?? {};
      const [asked, ...more] = parts(message, roomForLetter);
      const cut = more.length === 0 ? "" : "…";

      return {
        html: `<b>${escape(title)}</b>\n\n${asked?.html ?? ""}${cut}`,
        plain: `${title}\n\n${asked?.plain ?? ""}${cut}`,
        buttons: choices.map(({ label }, index) => [
          { text: label, callback_data: `say:${id}:${index}:${changedAt.toString(36)}` },
        ]),
      };
    }
    case "sending":
      return { ...said(own.sending), buttons: [] };
    case "done":
      return {
        ...said(
          held.action.kind === "share" && held.answer !== null
            ? foldedWords(words, held)
            : own.sent,
        ),
        buttons: [],
      };
    default:
      return { ...said(foldedWords(words, held)), buttons: [] };
  }
};

export interface Message {
  readonly card: Card;
  readonly instead: Card;
}

export const letterMessages = (
  language: Language,
  held: Held,
  before: Held | undefined,
  showFrom: boolean,
  chatId: number,
): ReadonlyArray<Message> => {
  const { buttons, ...ending } = endingOf(wordsIn[language], held);
  const all = messagesOf(piecesOf(language, held, before, showFrom));
  const messages = held.action.kind === "share" ? inOne(all) : all;

  return messages.map((pieces, index) => {
    const isLast = index === messages.length - 1;
    const part = drawn(pieces, isOver(held));
    const whole = {
      html: `${part.html}\n\n${ending.html}`,
      plain: `${part.plain}\n\n${ending.plain}`,
    };
    const said =
      !isLast || ending.plain === "" ? part : whole.plain.length > limit ? ending : whole;
    const rest = {
      link_preview_options: { is_disabled: true },
      ...(isLast && buttons.length > 0 ? { reply_markup: { inline_keyboard: buttons } } : {}),
    } as const;

    return {
      card: { chat_id: chatId, text: said.html, parse_mode: "HTML", ...rest },
      instead: { chat_id: chatId, text: said.plain, ...rest },
    };
  });
};

const presses = { send: "approve", undo: "undo", drop: "discard" } as const;

const isShareAnswer = Schema.is(ShareAnswer);

const isPress = (press: string): press is keyof typeof presses => Object.hasOwn(presses, press);

export const pressedOnLetter = (data: string | undefined) => {
  const [, choiceOf, index, changedAt] = /^say:([^:]+):(\d+):(\w+)$/.exec(data ?? "") ?? [];

  if (choiceOf !== undefined) {
    return {
      press: "answer",
      id: choiceOf,
      index: Number(index),
      changedAt: Number.parseInt(changedAt ?? "", 36),
    } as const;
  }
  const [, shareOf, shared] = /^share:([^:]+):(\w+)$/.exec(data ?? "") ?? [];

  if (shareOf !== undefined) {
    return isShareAnswer(shared)
      ? ({ press: "share", id: shareOf, choice: shared } as const)
      : null;
  }
  const [, press, id] = /^(\w+):(.+)$/.exec(data ?? "") ?? [];

  return press === undefined || id === undefined || !isPress(press)
    ? null
    : { press: presses[press], id };
};
