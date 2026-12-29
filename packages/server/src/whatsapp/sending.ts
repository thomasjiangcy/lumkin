import type { AnyMessageContent } from "baileys";
import { Duration, Effect, Schedule } from "effect";

import type { Card, Said } from "#external/card.ts";
import { type Channel, ChannelFailed, type SendPart } from "#external/channel.ts";
import { bold, parts } from "./format.ts";
import { type Drawn, letterMessages } from "./letters.ts";
import type { WhatsApp, WhatsAppRefused, WhatsAppUnavailable } from "./whatsapp.ts";

const typingEvery = Duration.seconds(10);
const mayNotWriteFirst = 463;

const whyOf = (failure: WhatsAppUnavailable | WhatsAppRefused) =>
  failure._tag === "WhatsAppUnavailable"
    ? new ChannelFailed({ why: "unavailable" })
    : failure.code === mayNotWriteFirst
      ? new ChannelFailed({ why: "unavailable", retryAfter: Duration.hours(1) })
      : new ChannelFailed({ why: "refused" });

const writtenOf = (said: Said) =>
  typeof said === "string"
    ? said
    : "bold" in said
      ? bold(said.bold)
      : "link" in said
        ? `${said.text}\n${said.link}`
        : said.address;

const drawn = ({ text, withoutLinks = text, buttons }: Card): Drawn => ({
  text: withoutLinks.map(writtenOf).join(""),
  buttons,
});

const contentOf = ({ text, buttons }: Drawn): AnyMessageContent => {
  const presses = buttons
    .flat()
    .flatMap((button) => ("press" in button ? [{ id: button.press, text: button.text }] : []));

  return presses.length === 0
    ? { text, linkPreview: null }
    : { replyButtons: { body: text, buttons: presses } };
};

type Sending = Pick<
  Channel,
  | "reply"
  | "acknowledge"
  | "leave"
  | "isInGroup"
  | "parts"
  | "sendCard"
  | "editCard"
  | "drawLetter"
  | "sendFile"
  | "showTyping"
>;

export const sendingThrough = (whatsApp: typeof WhatsApp.Service): Sending => {
  const send = (to: string, content: AnyMessageContent) =>
    Effect.mapError(whatsApp.send(to, content), whyOf);

  const sendCard = (to: string, card: Card) => send(to, contentOf(drawn(card)));

  return {
    reply: (to, text) => Effect.asVoid(send(to, { text })),
    acknowledge: (to, text) => (text === undefined ? Effect.void : send(to, { text })),
    leave: () => Effect.void,
    isInGroup: () => Effect.succeed(false),
    parts: (markdown) =>
      parts(markdown).map(
        (text): SendPart =>
          ({ externalId }, whenRefused) =>
            send(externalId, { text, linkPreview: null }).pipe(
              Effect.catchIf(
                ({ why }) => why === "refused",
                () => sendCard(externalId, whenRefused),
              ),
            ),
      ),
    sendCard: ({ externalId }, card) => sendCard(externalId, card),
    editCard: (externalId, _id, card) => sendCard(externalId, card),
    drawLetter: (letter) =>
      letterMessages(letter).map(({ looks, first, again }) => ({
        looks,
        send: (externalId) => send(externalId, contentOf(first)),
        redraw: (externalId) => send(externalId, contentOf(again)),
      })),
    sendFile: ({ externalId }, _file, link) =>
      Effect.flatMap(link, (card) => sendCard(externalId, card)),
    showTyping: (externalId) =>
      whatsApp
        .showTyping(externalId)
        .pipe(
          Effect.ignore,
          Effect.repeat(Schedule.spaced(typingEvery)),
          Effect.andThen(Effect.never),
        ),
  };
};
