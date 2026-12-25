import { Schema } from "effect";

import type { Ask, Disconnecting } from "@lumkin/api";

import {
  localModel,
  type LocalTranscriptionStatus,
} from "@lumkin/api/connections/local-transcription.ts";

import type { FilePlace, FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import type { Device } from "@lumkin/api/login.ts";
import type { PermissionAsked } from "@lumkin/api/providers.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import type { Words } from "@lumkin/words/en.ts";
import type { Why } from "@lumkin/words/failures.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { disconnectQuestion, switchQuestion } from "@lumkin/words/questions.ts";
import { connectionName, onPlan, servicesIn } from "@lumkin/words/services.ts";
import type { Button, Card } from "#connections/telegram.ts";
import { failureWordsAt } from "./failures.ts";
import { escape } from "./format.ts";

export interface Asked {
  readonly ask: typeof Ask.Type;
  readonly local?: typeof LocalTranscriptionStatus.Type | null;
  readonly files?: typeof FileStoreStatus.Type | null;
}

const disconnectFacts = (words: Words, from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return from.usedByOthers
        ? words.telegramChatDisconnectGoogleShared
        : words.telegramChatDisconnectGoogle;
    case "model":
      return from.next === null
        ? words.telegramChatOnlyModel
        : from.inUse
          ? words.telegramChatModelInUse({ name: connectionName(words, from.next) })
          : words.telegramChatModelNotInUse;
    case "search":
      return words.telegramChatDisconnectSearch;
    case "transcription":
      return words.telegramChatDisconnectTranscription;
    case "telegram":
      return inTurn(
        words,
        words.telegramChatDisconnectTelegram,
        from.ends === "everyone" ? words.telegramChatDisconnectEveryone : null,
      );
    case "machine":
      return words.disconnectMachineFacts;
  }
};

const forgottenKey = (words: Words, from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "model":
      return onPlan.has(from.provider)
        ? null
        : words.telegramChatForgetKey({ service: servicesIn(words)[from.provider] });
    case "search":
      return from.withKey ? words.telegramChatForgetKey({ service: words.servicesSearch }) : null;
    case "transcription":
      return from.keyFor === null
        ? null
        : words.telegramChatForgetToken({ service: words.servicesCloudflare });
    default:
      return null;
  }
};

const disconnectText = (words: Words, from: typeof Disconnecting.Type) => {
  const question = disconnectQuestion(words, from);
  const facts = disconnectFacts(words, from);
  const forgotten = forgottenKey(words, from);

  return [
    ...(from.kind === "telegram" ? [question, facts] : [inTurn(words, question, facts)]),
    ...(forgotten === null ? [] : [forgotten]),
  ].join("\n\n");
};

const disconnectWords = (words: Words, { kind }: typeof Disconnecting.Type) =>
  kind === "machine"
    ? { accept: words.buttonsRemove, accepted: words.telegramChatRemoved }
    : kind === "transcription"
      ? { accept: words.buttonsTurnOff, accepted: words.telegramChatTurnedOff }
      : { accept: words.buttonsDisconnect, accepted: words.telegramChatDisconnected };

const permissionQuestion = (words: Words, { permission, account }: typeof PermissionAsked.Type) => {
  switch (permission) {
    case "read_email":
      return words.telegramChatReadEmail({ account });
    case "write_drafts":
      return inTurn(
        words,
        words.telegramChatWriteDrafts({ account }),
        words.telegramChatCannotSend,
      );
    case "organize_email":
      return inTurn(
        words,
        words.telegramChatOrganizeEmail({ account }),
        words.telegramChatCannotSend,
      );
    case "read_calendars":
      return words.telegramChatReadCalendars({ account });
    case "change_events":
      return words.telegramChatChangeEvents({ account });
  }
};

const linkTo = (page: string, name: string) => `<a href="${page}">${name}</a>`;

const localWords = (
  words: Words,
  status: Exclude<typeof LocalTranscriptionStatus.Type, { _tag: "DoesNotFit" }>,
) => {
  const model = linkTo(localModel.page, localModel.name);

  switch (status._tag) {
    case "Absent":
      return {
        said: words.telegramChatRecommendModel({
          model,
          languages: linkTo(localModel.languagesPage, words.transcriptionCardLanguages),
        }),
        choose: words.cardsDownload,
      };
    case "Ready":
      return { said: words.telegramChatModelReady({ model }), choose: words.buttonsUseIt };
    case "DownloadFailed":
      return { said: words.telegramChatModelStopped({ model }), choose: words.buttonsTryAgain };
    case "Downloading":
      return { said: words.telegramChatModelDownloading({ model }), choose: null };
  }
};

const placeWords = (words: Words, place: typeof FilePlace.Type) =>
  place.kind === "server"
    ? words.telegramChatThisServer
    : words.telegramChatBucket({ name: place.name });

const filesWords = (words: Words, status: typeof FileStoreStatus.Type | null) => {
  if (status === null) {
    return words.telegramChatOwnBucket;
  }
  switch (status._tag) {
    case "Kept":
      return status.place.kind === "server"
        ? words.telegramChatOwnBucket
        : words.telegramChatFilesKept({ place: placeWords(words, status.place) });
    case "Moving": {
      const place = placeWords(words, status.place);

      return status.stopped === "no-room"
        ? words.telegramChatFilesWaiting({ place })
        : status.stopped === "unavailable"
          ? words.telegramChatFilesNotAnswering
          : words.telegramChatFilesMoving({ place });
    }
    case "Moved":
      return inTurn(
        words,
        words.telegramChatFilesMoved({ place: placeWords(words, status.place) }),
        status.lost > 0 ? words.telegramChatFilesLost({ count: status.lost }) : null,
        words.telegramChatDeleteOld({ place: placeWords(words, status.old) }),
      );
    case "Deleting":
      return words.telegramChatDeletingOld;
  }
};

type SetUpElsewhere = Exclude<
  typeof Ask.Type,
  { kind: "switch-model" | "disconnect" | "permission" }
>;

const setUpWords = (words: Words, ask: SetUpElsewhere, files: Asked["files"] = null) => {
  const open = words.buttonsSetUp;

  switch (ask.kind) {
    case "google":
      return { said: words.telegramChatNeeds({ name: words.servicesGoogle }), open };
    case "telegram":
      return { said: words.telegramChatNeeds({ name: words.servicesTelegram }), open };
    case "model":
      return { said: words.telegramChatNeedsModel, open };
    case "search":
      return { said: words.telegramChatMoreSearches, open };
    case "ios":
      return { said: words.telegramChatConnectApp, open };
    case "transcription":
      return { said: words.telegramChatTranscription, open };
    case "large-files":
      return { said: words.telegramChatLargeFiles, open };
    case "machine":
      return { said: words.telegramChatAddMachine, open: words.telegramChatAddIt };
    case "sign-ins":
      return { said: words.telegramChatSignIns, open: words.telegramChatSeeThem };
    case "invite":
      return {
        said: words.telegramChatInvite({ name: ask.name }),
        open: words.telegramChatGetLink,
      };
    case "files":
      return {
        said: filesWords(words, files),
        open: files === null || files._tag === "Kept" ? open : words.telegramChatSeeIt,
      };
  }
};

export const cardFor = (
  words: Words,
  { ask, local = null, files = null }: Asked,
  chatId: number,
  origin: string,
  pageLinked: "button" | "text" = "button",
): Card => {
  const { id } = ask;
  const notNow = { text: words.buttonsNotNow, callback_data: `no:${id}` };
  const page = `${origin}/asks/${id}`;

  if (ask.kind === "switch-model") {
    return {
      chat_id: chatId,
      text: escape(inTurn(words, switchQuestion(words, ask.to), words.telegramChatSwitchFacts)),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[notNow, { text: words.buttonsSwitch, callback_data: `switch:${id}` }]],
      },
    };
  }
  if (ask.kind === "disconnect") {
    return {
      chat_id: chatId,
      text: escape(disconnectText(words, ask.from)),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            notNow,
            {
              text: disconnectWords(words, ask.from).accept,
              callback_data: `disconnect:${id}`,
            },
          ],
        ],
      },
    };
  }
  if (ask.kind === "permission") {
    const question = escape(permissionQuestion(words, ask));

    return {
      chat_id: chatId,
      text:
        pageLinked === "button"
          ? question
          : `${question}\n\n${escape(words.telegramChatCanAllow)}\n\n<code>${escape(page)}</code>`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          pageLinked === "button" ? [notNow, { text: words.buttonsAllow, url: page }] : [notNow],
        ],
      },
    };
  }
  if (ask.kind === "transcription" && local !== null && local._tag !== "DoesNotFit") {
    const { said, choose } = localWords(words, local);
    const cloudflare = `${page}#cloudflare`;
    const first: Button =
      choose === null
        ? { text: words.buttonsCancel, callback_data: `stop:${id}` }
        : { text: choose, callback_data: `download:${id}` };
    const written = `${said}\n\n${escape(words.telegramChatOrCloudflare)}\n\n<code>${escape(cloudflare)}</code>`;

    return {
      chat_id: chatId,
      text: pageLinked === "button" ? said : written,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          pageLinked === "button"
            ? [first, { text: words.telegramChatUseCloudflare, url: cloudflare }]
            : [first],
          ...(choose === null ? [] : [[notNow]]),
        ],
      },
    };
  }
  if (ask.kind === "files" && files?._tag === "Moved") {
    return {
      chat_id: chatId,
      text: escape(filesWords(words, files)),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: words.filesCardKeep, callback_data: `no:${id}` },
            { text: words.filesCardDelete, callback_data: `clear:${id}` },
          ],
        ],
      },
    };
  }
  const { said, open } = setUpWords(words, ask, files);

  return pageLinked === "button"
    ? {
        chat_id: chatId,
        text: escape(said),
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[notNow, { text: open, url: page }]] },
      }
    : {
        chat_id: chatId,
        text: `${escape(said)}\n\n<code>${escape(page)}</code>`,
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[notNow]] },
      };
};

const acceptedText = (words: Words, { ask, local = null, files = null }: Asked, asked: string) => {
  const ending = (said: string) => `${asked}\n\n${said}`;

  switch (ask.kind) {
    case "switch-model":
      return ending(words.telegramChatSwitched);
    case "disconnect":
      return ending(disconnectWords(words, ask.from).accepted);
    case "permission":
      return ending(words.telegramChatAllowed);
    case "invite":
      return ending(words.telegramChatJoined);
    case "sign-ins":
      return ending(words.telegramChatDone);
    case "transcription":
      return local === null || local._tag === "DoesNotFit"
        ? ending(words.telegramChatConnected)
        : words.telegramChatCanTranscribe;
    case "files":
      return files?._tag === "Moved" || files?._tag === "Deleting"
        ? words.telegramChatOldDeleted
        : ending(files?._tag === "Moving" ? words.telegramChatDone : words.telegramChatConnected);
    default:
      return ending(words.telegramChatConnected);
  }
};

export const payloadFor = (words: Words, asked: Asked, card: Card) =>
  JSON.stringify({ ...card, accepted: acceptedText(words, asked, card.text) });

const Sent = Schema.fromJsonString(
  Schema.Struct({ text: Schema.String, accepted: Schema.optionalKey(Schema.String) }),
);

export const isDrawn = (payload: string, card: Card) =>
  JSON.stringify(JSON.parse(payload), (key, value) => (key === "accepted" ? undefined : value)) ===
  JSON.stringify(card);

interface Answered {
  readonly payload: string;
  readonly accepted: boolean;
  readonly closed: boolean;
}

export const closedText = (words: Words, card: Answered) => {
  const { text, accepted = `${text}\n\n${words.telegramChatDone}` } = Schema.decodeUnknownSync(
    Sent,
  )(card.payload);

  return card.accepted
    ? accepted
    : `${text}\n\n${card.closed ? words.telegramChatClosed : words.telegramChatNotNow}`;
};

export const closedCard = (words: Words, card: Answered, chatId: number): Card => ({
  chat_id: chatId,
  text: closedText(words, card),
  parse_mode: "HTML",
  link_preview_options: { is_disabled: true },
});

const newSignInWords = (words: Words, device: typeof Device.Type) =>
  words.newSignInAsked({ device: deviceName(words, device) });

export const newSignInCard = (
  words: Words,
  id: string,
  device: typeof Device.Type,
  chatId: number,
): Card => ({
  chat_id: chatId,
  text: newSignInWords(words, device),
  parse_mode: "HTML",
  reply_markup: {
    inline_keyboard: [
      [
        { text: words.newSignInNo, callback_data: `out:${id}` },
        { text: words.newSignInYes, callback_data: `mine:${id}` },
      ],
    ],
  },
});

export const answeredSignInCard = (
  words: Words,
  answer: "confirmed" | "ended",
  device: typeof Device.Type,
  chatId: number,
): Card => ({
  chat_id: chatId,
  text: `${newSignInWords(words, device)}\n\n${answer === "ended" ? words.newSignInSignedOut : words.newSignInWasYou}`,
  parse_mode: "HTML",
});

export const pressedOnSignIn = (data: string | undefined) => {
  const [, answer, id] = /^(out|mine):(.+)$/.exec(data ?? "") ?? [];

  return id === undefined ? null : { mine: answer === "mine", id };
};

const answers = {
  no: "decline",
  switch: "switch",
  disconnect: "disconnect",
  download: "download",
  stop: "stop",
  clear: "deleteOldFiles",
} as const;

const isAnswer = (answer: string): answer is keyof typeof answers => Object.hasOwn(answers, answer);

export const pressed = (data: string | undefined) => {
  const [, answer, askId] = /^(\w+):(.+)$/.exec(data ?? "") ?? [];

  return answer === undefined || askId === undefined || !isAnswer(answer)
    ? null
    : { answer: answers[answer], askId };
};

export const failureNotice = (
  words: Words,
  why: Why | null,
  chatId: number,
  origin: string,
  now: number,
  pageLinked: "button" | "text" = "button",
): Card => {
  const failure = failureWordsAt(words, why, now);

  if (failure.reconnect !== null) {
    const notice = (next: string) => `⚠️ ${escape(inTurn(words, failure.said, next))}`;

    return pageLinked === "button"
      ? {
          chat_id: chatId,
          text: notice(words.failuresReconnectOnPageThen),
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[{ text: words.failuresReconnect, url: origin }]] },
        }
      : {
          chat_id: chatId,
          text: `${notice(words.failuresReconnectAtThen)}\n\n<code>${escape(origin)}</code>`,
          parse_mode: "HTML",
        };
  }
  const said = inTurn(
    words,
    why === null ? null : words.failuresNoReply,
    failure.said,
    failure.wait,
    failure.next,
  );

  return {
    chat_id: chatId,
    text: [`⚠️ ${escape(said)}`, ...(failure.detail === null ? [] : [escape(failure.detail)])].join(
      "\n\n",
    ),
    parse_mode: "HTML",
  };
};

export const groupFailedText = (words: Words, run: string | null) =>
  run === null
    ? `⚠️ ${escape(words.failuresTryLater)}`
    : `⚠️ ${escape(words.failuresRun({ name: run }))}`;

const report = (
  words: Words,
  what: string,
  why: Why | null,
  chatId: number,
  origin: string,
  now: number,
  pageLinked: "button" | "text",
): Card => {
  const failure = failureWordsAt(words, why, now);
  const said = inTurn(
    words,
    what,
    why === null ? null : failure.said,
    failure.wait,
    failure.reconnect === null ? null : words.failuresReconnectOnPage,
  );
  const text = [`⚠️ ${escape(said)}`, ...(failure.detail === null ? [] : [escape(failure.detail)])];

  if (failure.reconnect !== null && pageLinked === "button") {
    return {
      chat_id: chatId,
      text: text.join("\n\n"),
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: words.failuresReconnect, url: origin }]] },
    };
  }

  return {
    chat_id: chatId,
    text: [...text, ...(failure.reconnect === null ? [] : [`<code>${escape(origin)}</code>`])].join(
      "\n\n",
    ),
    parse_mode: "HTML",
  };
};

export const runFailureNotice = (
  words: Words,
  run: string,
  why: Why | null,
  chatId: number,
  origin: string,
  now: number,
  pageLinked: "button" | "text" = "button",
) => report(words, words.failuresRun({ name: run }), why, chatId, origin, now, pageLinked);

export const groupFailureNotice = (
  words: Words,
  why: Why | null,
  chatId: number,
  origin: string,
  now: number,
  group: string | null,
  pageLinked: "button" | "text" = "button",
  run: string | null = null,
) => {
  const said =
    run === null
      ? group === null
        ? words.failuresNoReplyInAGroup
        : words.failuresNoReplyInGroup({ group })
      : group === null
        ? words.failuresRunInAGroup({ name: run })
        : words.failuresRunInGroup({ name: run, group });

  return report(words, said, why, chatId, origin, now, pageLinked);
};
