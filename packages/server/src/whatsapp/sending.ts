import type { AnyMessageContent } from "baileys";
import { Duration, Effect, Option, Schedule } from "effect";

import type { Card, Said } from "#external/card.ts";
import { type Channel, ChannelFailed, type Destination, type SendPart } from "#external/channel.ts";
import { optionKey } from "./answers.ts";
import { isGroup, isSelf, tagOf } from "./addresses.ts";
import { bold, type Part, parts } from "./format.ts";
import { type Drawn, letterMessages } from "./letters.ts";
import { quotable } from "./message.ts";
import type { WhatsApp, WhatsAppRefused, WhatsAppUnavailable } from "./whatsapp.ts";

const typingEvery = Duration.seconds(10);
const mayNotWriteFirst = 463;
const largestSent = 100_000_000;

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

const opening = ({ text, links }: NonNullable<Part["withButtons"]>) => ({
  interactive: {
    body: text,
    nativeFlow: {
      buttons: links.map(({ text, url }) => ({ type: "cta_url" as const, text, url })),
    },
  },
});

const ifRefused =
  <A>(instead: () => Effect.Effect<A, ChannelFailed>) =>
  (sending: Effect.Effect<A, ChannelFailed>) =>
    Effect.catchIf(sending, ({ why }) => why === "refused", instead);

type Sending = Pick<
  Channel,
  | "reply"
  | "acknowledge"
  | "leave"
  | "isInGroup"
  | "sendsSilently"
  | "parts"
  | "sendCard"
  | "redrawCard"
  | "drawLetter"
  | "sendFile"
  | "react"
  | "optionKey"
  | "sendPoll"
  | "showTyping"
>;

export const sendingThrough = (whatsApp: typeof WhatsApp.Service): Sending => {
  const isStillIn = (group: string) =>
    whatsApp.account.pipe(
      Effect.flatMap((account) =>
        Effect.map(whatsApp.group(group, "again"), ({ members }) =>
          Option.exists(account, ({ number, lid }) =>
            members.some((member) => isSelf({ number, lid }, member)),
          ),
        ),
      ),
      Effect.catchTags({
        WhatsAppRefused: () => Effect.succeed(false),
        WhatsAppUnavailable: () => Effect.succeed(true),
      }),
    );

  const orWhy =
    (to: string) =>
    <A>(sending: Effect.Effect<A, WhatsAppUnavailable | WhatsAppRefused>) =>
      Effect.catchTags(sending, {
        WhatsAppRefused: (refused) =>
          Effect.flatMap(isGroup(to) ? isStillIn(to) : Effect.succeed(true), (still) =>
            still ? Effect.fail(whyOf(refused)) : new ChannelFailed({ why: "gone" }),
          ),
        WhatsAppUnavailable: (failure) => Effect.fail(whyOf(failure)),
      });

  const sendTo = ({ externalId: to, key, question }: Destination, content: AnyMessageContent) =>
    whatsApp
      .send(to, content, {
        key,
        quoted: Option.getOrUndefined(
          Option.flatMap(Option.fromUndefinedOr(question), ({ payload }) => quotable(payload)),
        ),
      })
      .pipe(orWhy(to));

  const send = (to: string, content: AnyMessageContent) => sendTo({ externalId: to }, content);

  const sendCard = (to: Destination, card: Card) => sendTo(to, contentOf(drawn(card)));

  return {
    reply: (to, text) => Effect.asVoid(send(to, { text })),
    acknowledge: (to, text) => (text === undefined ? Effect.void : send(to, { text })),
    leave: (group) => Effect.mapError(whatsApp.leaveGroup(group), whyOf),
    isInGroup: (group, account) =>
      whatsApp.group(group).pipe(
        Effect.map(({ members }) => members.includes(account)),
        Effect.mapError(whyOf),
      ),
    sendsSilently: false,
    parts: (markdown, { tags, nooks }) =>
      parts(markdown, tags, nooks).map(
        ({ text, withButtons }, index): SendPart =>
          ({ question, ...rest }, whenRefused) => {
            const to = { ...rest, ...(index === 0 && question !== undefined ? { question } : {}) };
            const mentions = tags.flatMap(({ account }) =>
              text.includes(tagOf(account)) ? [account] : [],
            );
            const linked = sendTo(to, { text, linkPreview: null, mentions });
            const sending =
              withButtons === undefined
                ? linked
                : sendTo(to, { ...opening(withButtons), mentions }).pipe(ifRefused(() => linked));

            return sending.pipe(ifRefused(() => sendCard(rest, whenRefused)));
          },
      ),
    sendCard,
    redrawCard: (externalId, _id, card) => sendCard({ externalId }, card),
    drawLetter: (letter) =>
      letterMessages(letter).map(({ looks, first, again }) => ({
        looks,
        send: (to) => sendTo(to, contentOf(first)),
        redraw: (externalId) => send(externalId, contentOf(again)),
      })),
    sendFile: ({ externalId, key }, file, link) => {
      const sendLink = Effect.flatMap(link, (card) => sendCard({ externalId, key }, card));

      return file.size > largestSent
        ? sendLink
        : whatsApp.sendFile(externalId, file, key).pipe(
            orWhy(externalId),
            ifRefused(() => sendLink),
          );
    },
    react: ({ externalId, payload }, reaction, key) =>
      Option.match(quotable(payload), {
        onNone: () => Effect.void,
        onSome: (message) =>
          sendTo({ externalId, key }, { react: { text: reaction, key: message.key } }),
      }),
    optionKey,
    sendPoll: (to, { question, options, several }) =>
      Effect.map(
        sendTo(to, {
          poll: { name: question, values: [...options], selectableCount: several ? 0 : 1 },
        }),
        (externalId) => ({ externalId }),
      ),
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
