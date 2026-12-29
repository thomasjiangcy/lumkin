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
import {
  disconnectQuestion,
  setUpTitle,
  type SettingUp,
  switchQuestion,
} from "@lumkin/words/questions.ts";
import { connectionName, onPlan, servicesIn } from "@lumkin/words/services.ts";
import { type Button, type Card, saying, type Text, worded } from "./card.ts";
import { failureWordsAt } from "./failures.ts";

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

const localWords = (
  words: Words,
  status: Exclude<typeof LocalTranscriptionStatus.Type, { _tag: "DoesNotFit" }>,
): { readonly said: Text; readonly choose: string | null } => {
  const model = { link: localModel.page, text: localModel.name };

  switch (status._tag) {
    case "Absent":
      return {
        said: worded((put) =>
          words.telegramChatRecommendModel({
            model: put(model),
            languages: put({
              link: localModel.languagesPage,
              text: words.transcriptionCardLanguages,
            }),
          }),
        ),
        choose: words.cardsDownload,
      };
    case "Ready":
      return {
        said: worded((put) => words.telegramChatModelReady({ model: put(model) })),
        choose: words.buttonsUseIt,
      };
    case "DownloadFailed":
      return {
        said: worded((put) => words.telegramChatModelStopped({ model: put(model) })),
        choose: words.buttonsTryAgain,
      };
    case "Downloading":
      return {
        said: worded((put) => words.telegramChatModelDownloading({ model: put(model) })),
        choose: null,
      };
  }
};

const placeWords = (words: Words, place: typeof FilePlace.Type) =>
  place.kind === "server"
    ? words.telegramChatThisServer
    : words.telegramChatBucket({ name: place.name });

const filesWords = (
  words: Words,
  status: Exclude<typeof FileStoreStatus.Type, { _tag: "Kept" }>,
) => {
  switch (status._tag) {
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

const setUpWords = (words: Words, ask: SettingUp) =>
  ask.kind === "large-files"
    ? words.telegramChatLargeFiles
    : (ask.message ?? setUpTitle(words, ask));

const openWords = (words: Words, { kind }: SettingUp) => {
  switch (kind) {
    case "machine":
      return words.telegramChatAddIt;
    case "sign-ins":
      return words.telegramChatSeeThem;
    case "invite":
      return words.telegramChatGetLink;
    default:
      return words.buttonsSetUp;
  }
};

export const cardFor = (
  words: Words,
  { ask, local = null, files = null }: Asked,
  origin: string,
): Card => {
  const { id } = ask;
  const notNow: Button = { text: words.buttonsNotNow, press: `no:${id}` };
  const page = `${origin}/asks/${id}`;

  if (ask.kind === "switch-model") {
    return {
      text: [inTurn(words, switchQuestion(words, ask.to), words.telegramChatSwitchFacts)],
      buttons: [[notNow, { text: words.buttonsSwitch, press: `switch:${id}` }]],
    };
  }
  if (ask.kind === "disconnect") {
    return {
      text: [disconnectText(words, ask.from)],
      buttons: [
        [notNow, { text: disconnectWords(words, ask.from).accept, press: `disconnect:${id}` }],
      ],
    };
  }
  if (ask.kind === "permission") {
    const question = permissionQuestion(words, ask);

    return {
      text: [question],
      buttons: [[notNow, { text: words.buttonsAllow, url: page }]],
      withoutLinks: [`${question}\n\n${words.telegramChatCanAllow}\n\n`, { address: page }],
    };
  }
  if (ask.kind === "transcription" && local !== null && local._tag !== "DoesNotFit") {
    const { said: status, choose } = localWords(words, local);
    const text =
      local._tag === "Absent" || local._tag === "Ready"
        ? [`${setUpWords(words, ask)}\n\n`, ...status]
        : status;
    const cloudflare = `${page}#cloudflare`;
    const first: Button =
      choose === null
        ? { text: words.buttonsCancel, press: `stop:${id}` }
        : { text: choose, press: `download:${id}` };

    return {
      text,
      buttons: [
        [first, { text: words.telegramChatUseCloudflare, url: cloudflare }],
        ...(choose === null ? [] : [[notNow]]),
      ],
      withoutLinks: [...text, `\n\n${words.telegramChatOrCloudflare}\n\n`, { address: cloudflare }],
    };
  }
  if (ask.kind === "files" && files?._tag === "Moved") {
    return {
      text: [filesWords(words, files)],
      buttons: [
        [
          { text: words.filesCardKeep, press: `no:${id}` },
          { text: words.filesCardDelete, press: `clear:${id}` },
        ],
      ],
    };
  }
  const underway = ask.kind === "files" && files !== null && files._tag !== "Kept" ? files : null;
  const said = underway === null ? setUpWords(words, ask) : filesWords(words, underway);
  const open = underway === null ? openWords(words, ask) : words.telegramChatSeeIt;

  return {
    text: [said],
    buttons: [[notNow, { text: open, url: page }]],
    withoutLinks: [`${said}\n\n`, { address: page }],
  };
};

const acceptedText = (
  words: Words,
  { ask, local = null, files = null }: Asked,
  asked: Text,
): Text => {
  const ending = (said: string) => [...asked, `\n\n${said}`];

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
        : [words.telegramChatCanTranscribe];
    case "files":
      return files?._tag === "Moved" || files?._tag === "Deleting"
        ? [words.telegramChatOldDeleted]
        : ending(files?._tag === "Moving" ? words.telegramChatDone : words.telegramChatConnected);
    default:
      return ending(words.telegramChatConnected);
  }
};

const Said = Schema.Array(
  Schema.Union([
    Schema.String,
    Schema.Struct({ bold: Schema.String }),
    Schema.Struct({ link: Schema.String, text: Schema.String }),
    Schema.Struct({ address: Schema.String }),
  ]),
);

const Sent = Schema.fromJsonString(
  Schema.Struct({ card: Schema.Struct({ text: Said }), accepted: Said }),
);

export const payloadFor = (words: Words, asked: Asked, card: Card) =>
  JSON.stringify({ card, accepted: acceptedText(words, asked, card.text) });

interface Answered {
  readonly payload: string;
  readonly accepted: boolean;
  readonly closed: boolean;
}

export const closedCard = (words: Words, answered: Answered) => {
  const { card, accepted } = Schema.decodeUnknownSync(Sent)(answered.payload);

  return answered.accepted
    ? saying(...accepted)
    : saying(
        ...card.text,
        `\n\n${answered.closed ? words.telegramChatClosed : words.telegramChatNotNow}`,
      );
};

const newSignInWords = (words: Words, device: typeof Device.Type) =>
  words.newSignInAsked({ device: deviceName(words, device) });

export const newSignInCard = (words: Words, id: string, device: typeof Device.Type): Card => ({
  text: [newSignInWords(words, device)],
  buttons: [
    [
      { text: words.newSignInNo, press: `out:${id}` },
      { text: words.newSignInYes, press: `mine:${id}` },
    ],
  ],
});

export const answeredSignInCard = (
  words: Words,
  answer: "confirmed" | "ended",
  device: typeof Device.Type,
) =>
  saying(
    `${newSignInWords(words, device)}\n\n${answer === "ended" ? words.newSignInSignedOut : words.newSignInWasYou}`,
  );

const warning = (...said: ReadonlyArray<string | null>) =>
  `⚠️ ${said.filter((each) => each !== null).join("\n\n")}`;

export const failureNotice = (words: Words, why: Why | null, origin: string, now: number): Card => {
  const failure = failureWordsAt(words, why, now);

  if (failure.reconnect !== null) {
    const notice = (next: string) => warning(inTurn(words, failure.said, next));

    return {
      text: [notice(words.failuresReconnectOnPageThen)],
      buttons: [[{ text: words.failuresReconnect, url: origin }]],
      withoutLinks: [`${notice(words.failuresReconnectAtThen)}\n\n`, { address: origin }],
    };
  }
  const said = inTurn(
    words,
    why === null ? null : words.failuresNoReply,
    failure.said,
    failure.wait,
    failure.next,
  );

  return saying(warning(said, failure.detail));
};

export const groupFailedNotice = (words: Words, run: string | null) =>
  saying(warning(run === null ? words.failuresTryLater : words.failuresRun({ name: run })));

const report = (words: Words, what: string, why: Why | null, origin: string, now: number): Card => {
  const failure = failureWordsAt(words, why, now);
  const said = inTurn(
    words,
    what,
    why === null ? null : failure.said,
    failure.wait,
    failure.reconnect === null ? null : words.failuresReconnectOnPage,
  );
  const text = warning(said, failure.detail);

  return failure.reconnect === null
    ? saying(text)
    : {
        text: [text],
        buttons: [[{ text: words.failuresReconnect, url: origin }]],
        withoutLinks: [`${text}\n\n`, { address: origin }],
      };
};

export const runFailureNotice = (
  words: Words,
  run: string,
  why: Why | null,
  origin: string,
  now: number,
) => report(words, words.failuresRun({ name: run }), why, origin, now);

export const groupFailureNotice = (
  words: Words,
  why: Why | null,
  origin: string,
  now: number,
  group: string | null,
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

  return report(words, said, why, origin, now);
};
