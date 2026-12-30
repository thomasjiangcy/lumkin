import { Duration, Effect, Option, Schedule } from "effect";

import {
  type Bot,
  type Button,
  type Card,
  largestSent,
  type Telegram,
} from "#telegram/telegram.ts";
import type { Card as Shown } from "#external/card.ts";
import { type Channel, ChannelFailed, type Destination, type Manner } from "#external/channel.ts";
import { drawn, drawnWithoutLinks } from "./drawn.ts";
import { type Failure, whyOf } from "./failed.ts";
import { escape, type Part, parts, type Rich, type WithButtons, withTable } from "./format.ts";
import { letterMessages } from "./letters.ts";
import { type Places, placesFor } from "./places.ts";

const ifRefused =
  <B, E2, R2>(otherwise: () => Effect.Effect<B, E2, R2>) =>
  <A, E, R>(effect: Effect.Effect<A, E | ChannelFailed, R>) =>
    Effect.catchIf(
      effect,
      (error): error is E & ChannelFailed =>
        error instanceof ChannelFailed && error.why === "refused",
      otherwise,
    );

const inTelegram = (url: string) => {
  const opened = new URL(url);

  opened.pathname = `/telegram${opened.pathname}`;
  opened.hash = "";
  return opened.href;
};

const isGroup = (chatId: number) => chatId < 0;

const buttonsToChat = ({ links }: WithButtons): ReadonlyArray<Button> =>
  links.map(({ text, url }) => ({ text, web_app: { url: inTelegram(url) } }));

const buttonsToGroup = (username: string, { links }: WithButtons): ReadonlyArray<Button> =>
  links.map(({ text, url }) => ({ text, url: startingAt(username, url) }));

const wordsBeside = ({ html, links }: WithButtons) =>
  html === "" ? `<b>${links.map(({ name }) => escape(name)).join(", ")}</b>` : html;

const nooksPath = "/nooks/";

const startingAt = (username: string, url: string) => {
  const { pathname, search } = new URL(url);
  const nook = `${pathname.slice(nooksPath.length)}${search}`;

  return `https://t.me/${username}?startapp=${Buffer.from(nook).toString("base64url")}`;
};

const typingEvery = Duration.seconds(4);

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

export const sendingThrough = (
  telegram: typeof Telegram.Service,
  { token, username }: Bot,
): Sending => {
  const through = <A>(effect: Effect.Effect<A, Failure>) =>
    effect.pipe(
      Effect.tapErrorTag("TokenRefused", () => Effect.orDie(telegram.refused(token))),
      Effect.mapError(whyOf),
    );

  const sent = (effect: Effect.Effect<number, Failure>) => Effect.map(through(effect), String);

  const buttonsTo = (chatId: number, withButtons: WithButtons) =>
    isGroup(chatId)
      ? through(telegram.aboutBot(token)).pipe(
          Effect.filterOrFail(
            ({ miniApp }) => miniApp,
            () => new ChannelFailed({ why: "refused" }),
          ),
          Effect.as(buttonsToGroup(username, withButtons)),
        )
      : Effect.succeed(buttonsToChat(withButtons));

  const sendFirst = (
    card: Card,
    ...instead: ReadonlyArray<Card>
  ): Effect.Effect<string, ChannelFailed> => {
    const [next, ...rest] = instead;
    const sending = sent(telegram.sendCard(token, card));

    return next === undefined ? sending : sending.pipe(ifRefused(() => sendFirst(next, ...rest)));
  };

  const editFirst = (
    id: string,
    ...cards: ReadonlyArray<Card>
  ): Effect.Effect<string, ChannelFailed> => {
    const [card, ...rest] = cards;

    return card === undefined
      ? Effect.succeed(id)
      : through(telegram.editCard(token, Number(id), card)).pipe(
          Effect.as(id),
          ifRefused(() => editFirst(id, ...rest)),
        );
  };

  const sendAt = (chatId: number, { first, rest }: Places, card: Shown) => {
    const linked = drawn(chatId, card);
    const written = drawnWithoutLinks(chatId, card);

    return first === rest || first.reply_parameters === undefined
      ? sendFirst({ ...linked, ...rest }, { ...written, ...rest }, written)
      : sendFirst({ ...linked, ...first }, { ...linked, ...rest }, linked, written);
  };

  const sendPart = (
    chatId: number,
    { withButtons, ...part }: Part,
    manner: Manner,
    places: Places,
    whenRefused: Shown,
  ) => {
    const linked = sendLinked(chatId, part, manner, places, whenRefused);

    return withButtons === undefined
      ? linked
      : buttonsTo(chatId, withButtons).pipe(
          Effect.flatMap((buttons) =>
            sent(
              telegram.sendMessage(token, chatId, wordsBeside(withButtons), {
                html: true,
                previews: manner.previews,
                silent: manner.silent,
                place: places.first,
                buttons,
              }),
            ),
          ),
          ifRefused(() => linked),
        );
  };

  const sendLinked = (
    chatId: number,
    { html, plain }: Part,
    { previews, silent }: Manner,
    { first, rest }: Places,
    whenRefused: Shown,
  ) =>
    sent(
      telegram.sendMessage(token, chatId, html, { html: true, previews, silent, place: first }),
    ).pipe(
      ifRefused(() =>
        sent(telegram.sendMessage(token, chatId, plain, { previews, silent, place: rest })),
      ),
      ifRefused(() => sent(telegram.sendMessage(token, chatId, plain, { previews, silent }))),
      ifRefused(() => sent(telegram.sendCard(token, drawn(chatId, whenRefused)))),
    );

  const sendTable = (
    to: Destination,
    { rich, withButtons, instead }: Rich,
    manner: Manner,
    whenRefused: Shown,
  ) => {
    const chatId = Number(to.externalId);
    const { first, rest } = placesFor(to);

    const linked = sent(
      telegram.sendRichMessage(token, chatId, rich, { silent: manner.silent, place: first }),
    );
    const sending =
      withButtons === undefined
        ? linked
        : buttonsTo(chatId, withButtons).pipe(
            Effect.flatMap((buttons) =>
              sent(
                telegram.sendRichMessage(token, chatId, withButtons.html, {
                  silent: manner.silent,
                  place: first,
                  buttons,
                }),
              ),
            ),
            ifRefused(() => linked),
          );

    return sending.pipe(
      ifRefused(() =>
        Effect.forEach(instead, (part, index) =>
          sendPart(chatId, part, manner, { first: index === 0 ? first : rest, rest }, whenRefused),
        ).pipe(
          Effect.flatMap((all) => {
            const last = all.at(-1);

            return last === undefined
              ? sent(telegram.sendCard(token, drawn(chatId, whenRefused)))
              : Effect.succeed(last);
          }),
        ),
      ),
    );
  };

  return {
    reply: (externalId, text) =>
      Effect.asVoid(through(telegram.sendMessage(token, Number(externalId), text))),
    acknowledge: (press, text) => through(telegram.answerButton(token, press, text)),
    leave: (externalId) => through(telegram.leaveChat(token, Number(externalId))),
    isInGroup: (externalId, account) =>
      through(telegram.isInGroup(token, Number(externalId), Number(account))),
    sendsSilently: true,
    parts: (markdown, manner) => {
      const { nooks, tags } = manner;

      return Option.match(withTable(markdown, nooks, tags), {
        onSome: (table) => [
          (to: Destination, whenRefused: Shown) => sendTable(to, table, manner, whenRefused),
        ],
        onNone: () =>
          parts(markdown, nooks, tags).map(
            (part, index) => (to: Destination, whenRefused: Shown) => {
              const { first, rest } = placesFor(to);

              return sendPart(
                Number(to.externalId),
                part,
                manner,
                { first: index === 0 ? first : rest, rest },
                whenRefused,
              );
            },
          ),
      });
    },
    sendCard: (to, card) => sendAt(Number(to.externalId), placesFor(to), card),
    redrawCard: (externalId, id, card) => {
      const chatId = Number(externalId);

      return editFirst(id, drawn(chatId, card), drawnWithoutLinks(chatId, card));
    },
    drawLetter: (letter) =>
      letterMessages(letter).map(({ card, instead }) => {
        const at = (externalId: string) => ({ chat_id: Number(externalId) });

        return {
          looks: JSON.stringify(card),
          send: ({ externalId }) =>
            sendFirst({ ...at(externalId), ...card }, { ...at(externalId), ...instead }),
          redraw: (externalId, id) =>
            editFirst(id, { ...at(externalId), ...card }, { ...at(externalId), ...instead }),
        };
      }),
    sendFile: (to, file, link) => {
      const chatId = Number(to.externalId);
      const { rest } = placesFor(to);
      const sendLink = Effect.flatMap(link, (card) => sendAt(chatId, { first: rest, rest }, card));

      return file.size > largestSent
        ? sendLink
        : sent(telegram.sendFile(token, chatId, file, rest.message_thread_id)).pipe(
            ifRefused(() => sendLink),
          );
    },
    react: ({ externalId, id }, reaction) =>
      through(
        telegram.react(token, Number(externalId), Number(id), reaction.replaceAll("\u{fe0f}", "")),
      ),
    optionKey: (_option, index) => String(index),
    sendPoll: (to, poll) =>
      Effect.map(
        through(telegram.sendPoll(token, Number(to.externalId), poll, placesFor(to).first)),
        ({ messageId, pollId }) => ({ externalId: String(messageId), pollId }),
      ),
    showTyping: (externalId) =>
      telegram
        .typing(token, Number(externalId))
        .pipe(
          Effect.ignore,
          Effect.repeat(Schedule.spaced(typingEvery)),
          Effect.andThen(Effect.never),
        ),
  };
};
