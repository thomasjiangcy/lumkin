import type { Button, Card as Drawn } from "#telegram/telegram.ts";
import type { Card, Said } from "#external/card.ts";
import { escape } from "./format.ts";

const htmlOf = (said: Said) =>
  typeof said === "string"
    ? escape(said)
    : "bold" in said
      ? `<b>${escape(said.bold)}</b>`
      : "link" in said
        ? `<a href="${escape(said.link)}">${escape(said.text)}</a>`
        : `<code>${escape(said.address)}</code>`;

const plainOf = (said: Said) =>
  typeof said === "string"
    ? said
    : "bold" in said
      ? said.bold
      : "link" in said
        ? `${said.text}\n${said.link}`
        : said.address;

export const buttonsIn = (
  buttons: Card["buttons"],
  linked: boolean,
): Pick<Drawn, "reply_markup"> => {
  const rows = buttons
    .map((row) =>
      row.flatMap((button): ReadonlyArray<Button> =>
        "press" in button
          ? [{ text: button.text, callback_data: button.press }]
          : "copy" in button
            ? [{ text: button.text, copy_text: { text: button.copy } }]
            : linked
              ? [button]
              : [],
      ),
    )
    .filter((row) => row.length > 0);

  return rows.length === 0 ? {} : { reply_markup: { inline_keyboard: rows } };
};

const previewsIn = ({ text }: Card): Pick<Drawn, "link_preview_options"> =>
  text.some((said) => typeof said !== "string" && "link" in said)
    ? { link_preview_options: { is_disabled: true } }
    : {};

export const drawn = (chatId: number, card: Card): Drawn => ({
  chat_id: chatId,
  text: card.text.map(htmlOf).join(""),
  parse_mode: "HTML",
  ...previewsIn(card),
  ...buttonsIn(card.buttons, true),
});

export const drawnWithoutLinks = (chatId: number, card: Card): Drawn => ({
  chat_id: chatId,
  ...(card.withoutLinks === undefined
    ? { text: card.text.map(plainOf).join("") }
    : { text: card.withoutLinks.map(htmlOf).join(""), parse_mode: "HTML" as const }),
  ...previewsIn(card),
  ...buttonsIn(card.buttons, false),
});
