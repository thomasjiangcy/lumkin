import type { Held as HeldSchema } from "@lumkin/api/held.ts";
import { foldedWords, linesOf, written } from "@lumkin/words/emails.ts";
import type { Words } from "@lumkin/words/en.ts";
import type { Button, Card } from "#connections/telegram.ts";
import { escape, limit, lines, pack, type Part, parts } from "./format.ts";

type Held = typeof HeldSchema.Type;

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
  words: Words,
  { action, state }: Held,
  before: Held | undefined,
  showFrom: boolean,
): ReadonlyArray<Piece> => {
  const was = state === "waiting" || state === "failed" ? (before?.action ?? null) : null;
  const subject = action.subject === "" ? words.emailNoSubject : action.subject;

  return [
    ...linesOf(words, action, was, showFrom)
      .flatMap((line) => fitting(marked([line])))
      .map((part) => ({ ...part, between: "\n", quoted: false })),
    ...fitting({
      html: `<b>${marked([{ text: subject, changed: was !== null && was.subject !== action.subject }]).html}</b>`,
      plain: subject,
    }).map((part) => ({ ...part, between: "\n\n", quoted: false })),
    ...written(action.text, was?.text ?? null)
      .paragraphs.flatMap(({ pieces }) => fitting(marked(pieces)))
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

const settled: ReadonlySet<Held["state"]> = new Set(["done", "dropped", "replaced"]);

export const isSettled = ({ state }: Held) => settled.has(state);

const over: ReadonlySet<Held["state"]> = new Set([...settled, "unsure"]);

export const isOver = ({ state }: Held) => over.has(state);

const endingOf = (
  words: Words,
  held: Held,
): Part & { readonly buttons: ReadonlyArray<ReadonlyArray<Button>> } => {
  const { id, state, question, changedAt } = held;
  const said = (text: string) => ({ html: escape(text), plain: text });
  const discard = { text: words.buttonsDiscard, callback_data: `drop:${id}` };

  switch (state) {
    case "waiting":
      return {
        ...said(""),
        buttons: [[discard, { text: words.buttonsSend, callback_data: `send:${id}` }]],
      };
    case "failed":
      return {
        ...said(words.emailFailed),
        buttons: [[discard, { text: words.buttonsSendAgain, callback_data: `send:${id}` }]],
      };
    case "going":
      return {
        ...said(words.emailSending),
        buttons: [[{ text: words.buttonsUndo, callback_data: `undo:${id}` }]],
      };
    case "asked": {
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
      return { ...said(words.emailSending), buttons: [] };
    case "done":
      return { ...said(words.emailSent), buttons: [] };
    default:
      return { ...said(foldedWords(words, held)), buttons: [] };
  }
};

export interface Message {
  readonly card: Card;
  readonly instead: Card;
}

export const letterMessages = (
  words: Words,
  held: Held,
  before: Held | undefined,
  showFrom: boolean,
  chatId: number,
): ReadonlyArray<Message> => {
  const { buttons, ...ending } = endingOf(words, held);
  const messages = messagesOf(piecesOf(words, held, before, showFrom));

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
  const [, press, id] = /^(\w+):(.+)$/.exec(data ?? "") ?? [];

  return press === undefined || id === undefined || !isPress(press)
    ? null
    : { press: presses[press], id };
};
