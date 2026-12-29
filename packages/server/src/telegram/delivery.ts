import {
  Clock,
  Duration,
  Effect,
  FiberMap,
  Layer,
  Option,
  Queue,
  Redacted,
  Schedule,
  Stream,
} from "effect";

import type { StoredFile } from "@lumkin/api/content.ts";
import {
  type Bot,
  type Card,
  largestSent,
  type MessageRefused,
  type Place,
  Telegram,
  TelegramUnavailable,
  type TokenRefused,
} from "#connections/telegram.ts";
import {
  answeredCards,
  questionFor,
  linkedState,
  linkedThreads,
  recordEdited,
  recordRedrawn,
  recordSent,
  sentFor,
  setBlocked,
  unsentReplies,
} from "#external/threads.ts";
import type { Why } from "@lumkin/words/failures.ts";
import {
  answeredQuestions,
  recordClosed,
  recordQuestion,
  unsentQuestions,
} from "#login/new-sign-ins.ts";
import { publicUrl } from "#login/public-url.ts";
import { ownersLanguage, ownersWords } from "#words.ts";
import { shareFile } from "#control/shared-files.ts";
import { accountOf, accountOwner, groupOwner } from "#control/linked.ts";
import { Member } from "#member/member.ts";
import { CalendarServices } from "#calendar/services.ts";
import { EmailServices } from "#email/services.ts";
import { heldHere } from "#external/held.ts";
import { heldIn } from "#held/actions.ts";
import { openCards } from "#thread/asks.ts";
import { fileStoreStatus } from "#files/status.ts";
import { FileStore } from "#files/store.ts";
import { localStatus } from "#transcription/local/choosing.ts";
import { Updates } from "#updates.ts";
import { ownersZone } from "#settings.ts";
import {
  answeredSignInCard,
  cardFor,
  closedCard,
  failureNotice,
  groupFailedText,
  groupFailureNotice,
  isDrawn,
  newSignInCard,
  payloadFor,
  runFailureNotice,
} from "./cards.ts";
import { isOver, isSettled, letterMessages } from "./letters.ts";
import { fileLost, groupsLink, ownersLink } from "./files-sent.ts";
import { pairedBot } from "./pairing.ts";
import { eventWords, headed, type Part, parts, type Rich, withTable } from "./format.ts";
import { nookWords } from "./nooks.ts";
import { anywhere, type Places, placesFor } from "./places.ts";

const provider = "telegram";

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(5)),
]);

type PairedBot = Option.Option.Value<Effect.Success<typeof pairedBot>>;

interface Manner {
  readonly previews: boolean;
  readonly silent: boolean;
}

type Next = {
  readonly externalThreadId: string;
  readonly chatId: number;
  readonly eventId: string;
} & (
  | { readonly kind: "failed"; readonly name: string | null; readonly why: Why | null }
  | ({ readonly kind: "reply"; readonly index: number } & Part & Manner)
  | ({ readonly kind: "table"; readonly index: number } & Rich & Manner)
  | {
      readonly kind: "file";
      readonly index: number;
      readonly file: typeof StoredFile.Type;
      readonly original: boolean;
    }
);

export const nextPart = Effect.fn("telegram.nextPart")(function* (threadId: string, since = 0) {
  const linked = yield* linkedState(provider, threadId);

  if (Option.isNone(linked)) {
    return Option.none<Next>();
  }
  const { id, externalId } = linked.value;
  const at = { externalThreadId: id, chatId: Number(externalId) };

  for (const unsent of yield* unsentReplies(id, since)) {
    if (unsent.kind === "failed") {
      if (unsent.sent === 0) {
        return Option.some<Next>({
          ...at,
          kind: "failed",
          eventId: unsent.eventId,
          name: unsent.name,
          why: unsent.why,
        });
      }
      continue;
    }
    if (unsent.kind === "files") {
      const file = unsent.files?.sent?.[unsent.sent];

      if (file !== undefined) {
        return Option.some<Next>({
          ...at,
          kind: "file",
          eventId: unsent.eventId,
          index: unsent.sent,
          file,
          original: unsent.files?.originals === true,
        });
      }
      continue;
    }
    const { about, nook } = unsent;
    const text =
      about === null
        ? unsent.text
        : [
            unsent.text,
            eventWords(
              yield* ownersLanguage,
              about,
              yield* ownersZone,
              yield* Clock.currentTimeMillis,
            ),
          ]
            .filter((said) => said !== "")
            .join("\n\n");
    const markdown =
      nook !== null
        ? nookWords(
            yield* ownersWords,
            nook,
            text,
            (yield* publicUrl).origin,
            yield* Clock.currentTimeMillis,
          )
        : about === null
          ? text
          : headed(about.title, text);
    const table = withTable(markdown);

    if (Option.isSome(table)) {
      if (unsent.sent === 0) {
        return Option.some<Next>({
          ...at,
          kind: "table",
          eventId: unsent.eventId,
          index: 0,
          previews: unsent.previews,
          silent: unsent.preamble,
          ...table.value,
        });
      }
      continue;
    }
    const part = parts(markdown)[unsent.sent];

    if (part !== undefined) {
      return Option.some<Next>({
        ...at,
        kind: "reply",
        eventId: unsent.eventId,
        index: unsent.sent,
        previews: unsent.previews,
        silent: unsent.preamble,
        ...part,
      });
    }
  }
  return Option.none<Next>();
});

const reachable = Effect.fnUntraced(function* (threadId: string) {
  const { id } = yield* Member;
  const linked = yield* linkedState(provider, threadId);

  if (Option.isNone(linked)) {
    return linked;
  }
  const { audience, externalId } = linked.value;
  const owner = yield* (audience === "private" ? accountOwner : groupOwner)(provider, externalId);

  return Option.contains(owner, id) ? linked : Option.none();
});

type Linked = Option.Option.Value<Effect.Success<ReturnType<typeof linkedState>>>;

const typingChat = ({ externalId, working, asking }: Linked) =>
  working && !asking ? Option.some(Number(externalId)) : Option.none();

export const typingIn = Effect.fn("telegram.typingIn")(function* (threadId: string) {
  return Option.flatMap(yield* linkedState(provider, threadId), typingChat);
});

type Failure = TokenRefused | TelegramUnavailable | MessageRefused;

const persist = <A, R>(
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  effect: Effect.Effect<A, Failure, R>,
) =>
  effect.pipe(
    Effect.tapError((error) =>
      error._tag === "TelegramUnavailable" || (error._tag === "MessageRefused" && !error.chatGone)
        ? Effect.andThen(
            Effect.logWarning("Couldn't send to Telegram, so Lumkin will try again"),
            error._tag === "TelegramUnavailable" && error.retryAfter !== undefined
              ? Effect.sleep(error.retryAfter)
              : Effect.void,
          )
        : Effect.void,
    ),
    Effect.retry({
      schedule: backoff,
      while: (error) =>
        error._tag === "TelegramUnavailable" ||
        (error._tag === "MessageRefused" && !error.chatGone),
    }),
    Effect.map(Option.some),
    Effect.catchTags({
      TokenRefused: () => Effect.as(Effect.orDie(telegram.refused(bot.token)), Option.none<A>()),
      TelegramUnavailable: () => Effect.succeedNone,
      MessageRefused: () =>
        Effect.as(
          Effect.andThen(
            Effect.logWarning(
              "The bot can't message this chat anymore, so Lumkin stopped sending replies there",
            ),
            setBlocked(provider, String(chatId), true),
          ),
          Option.none<A>(),
        ),
    }),
  );

const sendNotice = (
  telegram: typeof Telegram.Service,
  { token }: Bot,
  chatId: number,
  { html, plain }: Part,
  place: Place,
) => {
  const card = { chat_id: chatId, link_preview_options: { is_disabled: true } } as const;

  return telegram
    .sendCard(token, { ...card, ...place, text: html, parse_mode: "HTML" })
    .pipe(
      Effect.catchTag("MessageRefused", (refused) =>
        refused.chatGone
          ? Effect.fail(refused)
          : telegram.sendCard(token, { ...card, text: plain }),
      ),
    );
};

const sendFile = Effect.fn("telegram.sendFile")(function* <R>(
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  { file, original }: Extract<Next, { kind: "file" }>,
  linkTo: Effect.Effect<Part, never, R>,
  place: Place,
) {
  const store = yield* FileStore;
  const kept = yield* Effect.mapError(store.has(file.hash), () => new TelegramUnavailable({}));

  if (Option.isNone(kept)) {
    return yield* sendNotice(telegram, bot, chatId, fileLost(yield* ownersWords, file), place);
  }
  if (file.size > largestSent) {
    return yield* sendNotice(telegram, bot, chatId, yield* linkTo, place);
  }

  return yield* telegram
    .sendFile(
      bot.token,
      chatId,
      {
        name: file.name ?? "file",
        mediaType: file.mediaType,
        size: file.size,
        contents: store.get(file.hash),
        original,
      },
      place.message_thread_id,
    )
    .pipe(
      Effect.catchTag("MessageRefused", (refused) =>
        refused.chatGone
          ? Effect.fail(refused)
          : Effect.flatMap(linkTo, (link) => sendNotice(telegram, bot, chatId, link, place)),
      ),
    );
});

const closeCards = Effect.fn("telegram.closeCards")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  externalThreadId: string,
  chatId: number,
) {
  const words = yield* ownersWords;

  for (const card of yield* answeredCards(externalThreadId)) {
    const closed = yield* persist(
      telegram,
      bot,
      chatId,
      telegram
        .editCard(bot.token, Number(card.externalId), closedCard(words, card, chatId))
        .pipe(
          Effect.catchTag("MessageRefused", (refused) =>
            refused.chatGone ? Effect.fail(refused) : Effect.void,
          ),
        ),
    );

    if (Option.isNone(closed)) {
      return false;
    }
    yield* recordEdited(externalThreadId, card.externalId);
  }
  return true;
});

const sendFirst = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  card: Card,
  ...instead: ReadonlyArray<Card>
): Effect.Effect<{ messageId: number; card: Card }, Failure> =>
  telegram.sendCard(bot.token, card).pipe(
    Effect.map((messageId) => ({ messageId, card })),
    Effect.catchTag("MessageRefused", (refused) => {
      const [next, ...rest] = instead;

      return refused.chatGone || next === undefined
        ? Effect.fail(refused)
        : sendFirst(telegram, bot, next, ...rest);
    }),
  );

const sendLinked = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  card: Card,
  ...instead: ReadonlyArray<Card>
) => persist(telegram, bot, chatId, sendFirst(telegram, bot, card, ...instead));

const tellOwner = Effect.fn("telegram.tellOwner")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  origin: string,
  group: Linked,
  failed: { readonly eventId: string; readonly name: string | null; readonly why: Why | null },
) {
  const owner = yield* Effect.flatMap(Member, ({ id }) => accountOf(provider, id));

  if (Option.isNone(owner)) {
    return;
  }
  const chatId = Number(owner.value.account);
  const question = yield* questionFor(group.id, failed.eventId);
  const now = yield* Clock.currentTimeMillis;
  const words = yield* ownersWords;
  const notice = (pageLinked: "button" | "text") =>
    groupFailureNotice(words, failed.why, chatId, origin, now, group.name, pageLinked, failed.name);
  const replying = Option.map(question, ({ externalId }) => ({
    ...notice("button"),
    reply_parameters: { chat_id: Number(group.externalId), message_id: Number(externalId) },
  }));

  yield* Option.match(replying, {
    onNone: () => sendLinked(telegram, bot, chatId, notice("button"), notice("text")),
    onSome: (card) => sendLinked(telegram, bot, chatId, card, notice("button"), notice("text")),
  });
});

const editFirst = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  messageId: number,
  card: Card,
  ...instead: ReadonlyArray<Card>
): Effect.Effect<Card, Failure> =>
  Effect.as(telegram.editCard(bot.token, messageId, card), card).pipe(
    Effect.catchTag("MessageRefused", (refused) => {
      const [next, ...rest] = instead;

      return refused.chatGone
        ? Effect.fail(refused)
        : next === undefined
          ? Effect.succeed(card)
          : editFirst(telegram, bot, messageId, next, ...rest);
    }),
  );

const sendCard = Effect.fn("telegram.sendCard")(function* (
  telegram: typeof Telegram.Service,
  bot: Bot,
  origin: string,
  threadId: string,
  externalThreadId: string,
  chatId: number,
) {
  const words = yield* ownersWords;

  for (const card of yield* openCards(threadId)) {
    const local = card.ask.kind === "transcription" ? yield* localStatus : null;
    const files = card.ask.kind === "files" ? yield* fileStoreStatus : null;
    const asked = { ...card, local, files };
    const linked = cardFor(words, asked, chatId, origin);
    const written = cardFor(words, asked, chatId, origin, "text");
    const before = yield* sentFor(card.eventId);

    if (Option.isSome(before)) {
      const { externalId, payload } = before.value;

      if (payload === null || ![linked, written].some((each) => isDrawn(payload, each))) {
        const redrawn = yield* persist(
          telegram,
          bot,
          chatId,
          editFirst(telegram, bot, Number(externalId), linked, written),
        );

        if (Option.isSome(redrawn)) {
          yield* recordRedrawn(
            externalThreadId,
            externalId,
            payloadFor(words, asked, redrawn.value),
          );
        }
      }
      continue;
    }
    const sent = yield* sendLinked(telegram, bot, chatId, linked, written);

    if (Option.isSome(sent)) {
      yield* recordSent({
        externalThreadId,
        externalId: String(sent.value.messageId),
        eventId: card.eventId,
        part: 0,
        payload: payloadFor(words, asked, sent.value.card),
      });
    }
  }
});

const drawLetters = Effect.fn("telegram.drawLetters")(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
  threadId: string,
  externalThreadId: string,
  chatId: number,
) {
  const here = yield* heldHere(externalThreadId, bot.pairedAt);

  if (here.length === 0) {
    return;
  }
  const language = yield* ownersLanguage;
  const all = yield* heldIn(
    threadId,
    here.map(({ toolCallId }) => toolCallId),
  );
  const emails = yield* Effect.forEach(yield* EmailServices, ({ accounts }) => accounts);
  const calendars = yield* Effect.forEach(
    (yield* CalendarServices).values(),
    ({ accounts }) => accounts,
  );
  const severalAccounts = {
    email: emails.flat().length > 1,
    invitation: calendars.flat().length > 1,
  };

  for (const { id, eventId, turnEnded, shown } of here) {
    const held = all.find((each) => each.id === id);

    if (held === undefined) {
      continue;
    }
    const before = all.find(({ replacedBy }) => replacedBy === id);
    const messages = letterMessages(
      language,
      held,
      before,
      severalAccounts[held.action.kind],
      chatId,
    );

    for (const [index, { card, instead }] of messages.entries()) {
      const part = messages.length - 1 - index;
      const sent = shown.find((each) => each.part === part);
      const payload = JSON.stringify(card);

      if (sent === undefined && turnEnded && !isOver(held)) {
        const added = yield* sendLinked(telegram, bot, chatId, card, instead);

        if (Option.isNone(added)) {
          return;
        }
        yield* recordSent({
          externalThreadId,
          externalId: String(added.value.messageId),
          eventId,
          part,
          payload,
        });
      } else if (sent !== undefined && sent.payload !== payload) {
        const redrawn = yield* persist(
          telegram,
          bot,
          chatId,
          editFirst(telegram, bot, Number(sent.externalId), card, instead),
        );

        if (Option.isNone(redrawn)) {
          return;
        }
        yield* recordRedrawn(externalThreadId, sent.externalId, payload);
      }
    }
    if (isSettled(held)) {
      yield* Effect.forEach(shown, ({ externalId }) => recordEdited(externalThreadId, externalId), {
        discard: true,
      });
    }
  }
});

type Cards = readonly [Card, ...ReadonlyArray<Card>];

const partOf = ({ first, rest }: Places, index: number): Places => ({
  first: index === 0 ? first : rest,
  rest,
});

const sendReply = (
  telegram: typeof Telegram.Service,
  { token }: Bot,
  chatId: number,
  { html, plain }: Part,
  { previews, silent }: Manner,
  { first, rest }: Places,
  whenRefused: Card,
) =>
  telegram.sendMessage(token, chatId, html, { html: true, previews, silent, place: first }).pipe(
    Effect.catchTag("MessageRefused", (refused) =>
      refused.chatGone
        ? Effect.fail(refused)
        : telegram.sendMessage(token, chatId, plain, { previews, silent, place: rest }),
    ),
    Effect.catchTag("MessageRefused", (refused) =>
      refused.chatGone || rest.message_thread_id === undefined
        ? Effect.fail(refused)
        : telegram.sendMessage(token, chatId, plain, { previews, silent }),
    ),
    Effect.catchTag("MessageRefused", (refused) =>
      refused.chatGone ? Effect.fail(refused) : telegram.sendCard(token, whenRefused),
    ),
  );

const sendTable = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  { rich, instead, previews, silent }: Extract<Next, { kind: "table" }>,
  places: Places,
  whenRefused: Card,
) =>
  telegram.sendRichMessage(bot.token, chatId, rich, { silent, place: places.first }).pipe(
    Effect.catchTag("MessageRefused", (refused) =>
      refused.chatGone
        ? Effect.fail(refused)
        : Effect.forEach(instead, (part, index) =>
            sendReply(
              telegram,
              bot,
              chatId,
              part,
              { previews, silent },
              partOf(places, index),
              whenRefused,
            ),
          ).pipe(
            Effect.flatMap((sent) => {
              const last = sent.at(-1);

              return last === undefined
                ? telegram.sendCard(bot.token, whenRefused)
                : Effect.succeed(last);
            }),
          ),
    ),
  );

const deliver = Effect.fn("telegram.deliver")(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
  origin: string,
  threadId: string,
) {
  const { id: memberId } = yield* Member;
  const linked = yield* reachable(threadId);

  if (Option.isNone(linked)) {
    return;
  }
  const externalThreadId = linked.value.id;
  const chatId = Number(linked.value.externalId);
  const shared = linked.value.audience === "shared";

  const failedCards = Effect.fnUntraced(function* (
    name: string | null,
    why: Why | null,
    { first, rest }: Places,
  ): Effect.fn.Return<
    Cards,
    Effect.Error<typeof ownersWords>,
    Effect.Services<typeof ownersWords>
  > {
    const now = yield* Clock.currentTimeMillis;
    const words = yield* ownersWords;

    if (shared) {
      const card = {
        chat_id: chatId,
        text: groupFailedText(words, name),
        parse_mode: "HTML",
      } as const;

      return [{ ...card, ...first }, { ...card, ...rest }, card];
    }
    const notice = (pageLinked: "button" | "text") =>
      name === null
        ? failureNotice(words, why, chatId, origin, now, pageLinked)
        : runFailureNotice(words, name, why, chatId, origin, now, pageLinked);

    return [notice("button"), notice("text")];
  });

  const sending = Effect.fnUntraced(function* (next: Next) {
    const places = shared ? yield* placesFor(externalThreadId, next.eventId) : anywhere;

    switch (next.kind) {
      case "failed": {
        const cards = yield* failedCards(next.name, next.why, places);

        return Effect.map(sendFirst(telegram, bot, ...cards), ({ messageId }) => messageId);
      }
      case "file": {
        const words = yield* ownersWords;
        const linkTo = yield* Effect.cachedWithTTL(
          shared
            ? Effect.map(Effect.orDie(shareFile(memberId, next.file)), (token) =>
                groupsLink(words, next.file, origin, token),
              )
            : Effect.succeed(ownersLink(words, next.file, origin)),
          Duration.hours(1),
        );

        return sendFile(telegram, bot, chatId, next, linkTo, places.rest);
      }
      case "reply": {
        const [whenRefused] = yield* failedCards(null, null, anywhere);

        return sendReply(
          telegram,
          bot,
          chatId,
          next,
          next,
          partOf(places, next.index),
          whenRefused,
        );
      }
      case "table": {
        const [whenRefused] = yield* failedCards(null, null, anywhere);

        return sendTable(telegram, bot, chatId, next, places, whenRefused);
      }
    }
  });

  if (!(yield* closeCards(telegram, bot, externalThreadId, chatId))) {
    return;
  }
  while (true) {
    const next = yield* nextPart(threadId, bot.pairedAt);

    if (Option.isNone(next)) {
      break;
    }
    const sent = yield* persist(telegram, bot, chatId, yield* sending(next.value));

    if (Option.isNone(sent)) {
      return;
    }
    const { kind, eventId } = next.value;

    yield* recordSent({
      externalThreadId,
      externalId: String(sent.value),
      eventId,
      part: kind === "failed" ? 0 : next.value.index,
    });
    if (next.value.kind === "failed" && shared) {
      yield* tellOwner(telegram, bot, origin, linked.value, next.value);
    }
  }
  yield* sendCard(telegram, bot, origin, threadId, externalThreadId, chatId);
  yield* drawLetters(telegram, bot, threadId, externalThreadId, chatId);
});

const askAboutSignIns = Effect.fn("telegram.askAboutSignIns")(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
) {
  const { id: memberId } = yield* Member;
  const chatId = Number(bot.account);
  const words = yield* ownersWords;

  for (const { id, device } of yield* unsentQuestions(memberId, bot.pairedAt)) {
    const sent = yield* sendLinked(telegram, bot, chatId, newSignInCard(words, id, device, chatId));

    if (Option.isNone(sent)) {
      return;
    }
    yield* recordQuestion(id, bot.account, String(sent.value.messageId));
  }
  for (const question of yield* answeredQuestions(memberId, bot.pairedAt)) {
    const askedIn = Number(question.chatId);
    const card = answeredSignInCard(words, question.answer, question.device, askedIn);
    const closed = yield* persist(
      telegram,
      bot,
      askedIn,
      editFirst(telegram, bot, Number(question.messageId), card),
    );

    if (Option.isSome(closed)) {
      yield* recordClosed(question.id);
    }
  }
});

const typing = (telegram: typeof Telegram.Service, bot: Bot, chatId: number) =>
  telegram
    .typing(bot.token, chatId)
    .pipe(Effect.ignore, Effect.repeat(Schedule.spaced(Duration.seconds(4))));

const run = Effect.fn("telegram.delivery")(function* (
  telegram: typeof Telegram.Service,
  bot: PairedBot,
) {
  const { origin } = yield* Effect.orDie(publicUrl);
  const updates = yield* (yield* Updates).listen("telegram-delivery");
  const typingLoops = yield* FiberMap.make<string>();
  const deliveries = yield* FiberMap.make<string>();
  const mailboxes = new Map<string, Queue.Queue<void>>();

  const mailboxFor = Effect.fnUntraced(function* (threadId: string) {
    const existing = mailboxes.get(threadId);

    if (existing !== undefined) {
      return existing;
    }
    const mailbox = yield* Queue.sliding<void>(1);

    mailboxes.set(threadId, mailbox);
    yield* FiberMap.run(
      deliveries,
      threadId,
      Queue.take(mailbox).pipe(
        Effect.andThen(deliver(telegram, bot, origin, threadId)),
        Effect.catchCause((cause) => Effect.logWarning("Couldn't send replies on Telegram", cause)),
        Effect.forever,
      ),
    );
    return mailbox;
  });

  const changed = Effect.fnUntraced(
    function* (threadId: string) {
      const linked = yield* reachable(threadId);
      const chat = Option.flatMap(linked, typingChat);

      if (Option.isSome(chat)) {
        yield* FiberMap.run(typingLoops, threadId, typing(telegram, bot, chat.value), {
          onlyIfMissing: true,
        });
      } else {
        yield* FiberMap.remove(typingLoops, threadId);
      }
      if (Option.isSome(linked)) {
        yield* Queue.offer(yield* mailboxFor(threadId), undefined);
      }
    },
    Effect.catchCause((cause) => Effect.logWarning("Couldn't check a thread for Telegram", cause)),
  );

  const signInUpdates = yield* (yield* Updates).listen("telegram-delivery");

  yield* signInUpdates.pipe(
    Stream.filter(({ type }) => type === "sign-ins-changed"),
    Stream.map(() => undefined),
    Stream.merge(Stream.make(undefined)),
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() =>
      askAboutSignIns(telegram, bot).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Couldn't ask about a sign-in on Telegram", cause),
        ),
      ),
    ),
    Effect.forkScoped,
  );
  yield* Effect.forEach(yield* linkedThreads(provider), changed, { discard: true });
  yield* Stream.runForEach(updates, (update) =>
    update.type === "thread-changed" ? changed(update.threadId) : Effect.void,
  );
});

const sameBot = (a: Option.Option<PairedBot>, b: Option.Option<PairedBot>) =>
  Option.isNone(a) || Option.isNone(b)
    ? Option.isNone(a) && Option.isNone(b)
    : Redacted.value(a.value.token) === Redacted.value(b.value.token) &&
      a.value.refused === b.value.refused &&
      a.value.account === b.value.account &&
      a.value.pairedAt === b.value.pairedAt;

export const Delivery = Layer.effectDiscard(
  Effect.gen(function* () {
    const telegram = yield* Telegram;
    const updates = yield* (yield* Updates).listen("telegram-delivery");

    yield* updates.pipe(
      Stream.filter(({ type }) => type === "connections-changed"),
      Stream.map(() => undefined),
      Stream.merge(Stream.make(undefined)),
      Stream.mapEffect(() => pairedBot),
      Stream.changesWith(sameBot),
      Stream.switchMap((bot) =>
        Stream.fromEffect(
          Option.isNone(bot) || bot.value.refused
            ? Effect.never
            : Effect.scoped(run(telegram, bot.value)),
        ),
      ),
      Stream.runDrain,
      Effect.forkScoped,
    );
  }),
);
