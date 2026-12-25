import { Schema } from "effect";

import type { Ask, Disconnecting, ModelSwitch } from "@lumkin/api";

import {
  localModel,
  type LocalTranscriptionStatus,
} from "@lumkin/api/connections/local-transcription.ts";

import type { FilePlace, FileStoreStatus } from "@lumkin/api/connections/file-store.ts";
import type { Device } from "@lumkin/api/login.ts";
import type {
  ModelProvider,
  PermissionAsked,
  TranscriptionService,
} from "@lumkin/api/providers.ts";
import { deviceName } from "@lumkin/words/devices.ts";
import type { Words } from "@lumkin/words/en.ts";
import type { Why } from "@lumkin/words/failures.ts";
import type { Button, Card } from "#connections/telegram.ts";
import { providerNames } from "#model/providers.ts";
import { failureWordsAt } from "./failures.ts";
import { escape } from "./format.ts";

export interface Asked {
  readonly ask: typeof Ask.Type;
  readonly local?: typeof LocalTranscriptionStatus.Type | null;
  readonly files?: typeof FileStoreStatus.Type | null;
}

const mentionsSending = "Google's page also mentions sending, but I can't send email.";

const needed = { google: "Google", telegram: "Telegram", model: "a model" } as const;

const moreSearchesWords =
  "I can search the web more with an account of your own. You set it up on Lumkin's page";

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${providerNames[provider]}?`
    : name === ""
      ? `Switch back to your ${providerNames[provider]}'s own model?`
      : `Switch to ${name}?`;

const disconnectQuestion = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return from.usedByOthers
        ? `Disconnect ${from.account}? I won't be able to use its Gmail or Calendar for you. Someone else here uses it too, so theirs stays connected. I'll forget its events, and your reminders about them. What I already read stays in your threads.`
        : `Disconnect ${from.account}? I won't be able to use its Gmail or Calendar, and my access ends at Google too. I'll forget its events, and your reminders about them. What I already read stays in your threads. Another Lumkin set up with the same Google app loses this account as well.`;
    case "model": {
      const name = providerNames[from.provider];
      const asked = `Disconnect your ${from.provider.endsWith("_api") ? `${name} key` : name}?`;

      return from.next === null
        ? `${asked} It's the only one connected, so I can't reply anywhere until you connect another on Lumkin's page.`
        : from.inUse
          ? `${asked} I'll think with your ${providerNames[from.next]} instead.`
          : `${asked} I'm not using it now, so my replies don't change.`;
    }
    case "search":
      return "Disconnect Parallel? I can still search the web, just not as much.";
    case "transcription":
      return "Turn off transcription? I won't be able to transcribe audio from you, or anyone you've invited.";
    case "telegram":
      return `Disconnect @${from.account}?\n\nThis chat goes quiet: your messages here won't reach me, and I can't reply. You can still find me on Lumkin's page.${from.ends === "everyone" ? " It goes quiet for everyone else here too." : ""}`;
    case "machine":
      return `Remove ${from.name}? It disconnects now, and can't connect again unless you add it again.`;
  }
};

const permissionQuestion = ({ permission, account }: typeof PermissionAsked.Type) => {
  switch (permission) {
    case "read_email":
      return `Let me read your email in ${account}?`;
    case "write_drafts":
      return `Let me write drafts in ${account}? ${mentionsSending}`;
    case "organize_email":
      return `Let me archive email and mark it as read in ${account}? ${mentionsSending}`;
    case "read_calendars":
      return `Let me see your calendars in ${account}?`;
    case "change_events":
      return `Let me change your calendar in ${account}?`;
  }
};

const signInsWords = "You can see where you're signed in on Lumkin's page";

const forgets = (site: string, key = "key") =>
  `\n\nI'll forget your ${site} ${key}. The ${key} itself still works until you delete it at ${site}.`;

const modelKeys: Readonly<Record<typeof ModelProvider.Type, string>> = {
  claude_plan: "",
  chatgpt_plan: "",
  anthropic_api: forgets("Anthropic"),
  openai_api: forgets("OpenAI"),
};

const transcriptionKeys: Readonly<Record<typeof TranscriptionService.Type, string>> = {
  cloudflare_workers_ai: forgets("Cloudflare", "token"),
};

const forgottenKey = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "model":
      return modelKeys[from.provider];
    case "search":
      return from.withKey ? forgets("Parallel") : "";
    case "transcription":
      return from.keyFor === null ? "" : transcriptionKeys[from.keyFor];
    default:
      return "";
  }
};

const disconnectButton = ({ kind }: typeof Disconnecting.Type) =>
  kind === "machine" ? "Remove" : kind === "transcription" ? "Turn off" : "Disconnect";

const linkTo = (page: string, words: string) => `<a href="${page}">${words}</a>`;

const localWords = (
  status: Exclude<typeof LocalTranscriptionStatus.Type, { _tag: "DoesNotFit" }>,
) => {
  const model = linkTo(localModel.page, localModel.name);

  switch (status._tag) {
    case "Absent":
      return {
        said: `I need a model to transcribe audio. I recommend ${model}, which runs free on your server, in ${linkTo(localModel.languagesPage, localModel.languages)}.`,
        choose: "Download",
      };
    case "Ready":
      return {
        said: `I need a model to transcribe audio. ${model} is already on your server.`,
        choose: "Use it",
      };
    case "DownloadFailed":
      return { said: `The download of ${model} stopped.`, choose: "Try again" };
    case "Downloading":
      return {
        said: `Downloading ${model} to your server. I'll tell you when it's ready.`,
        choose: null,
      };
  }
};

const placeWords = (place: typeof FilePlace.Type) =>
  place.kind === "server" ? "this server" : `the bucket ${place.name}`;

const deletingWords = "Deleting the old copies of your files";

const filesWords = (status: typeof FileStoreStatus.Type) => {
  switch (status._tag) {
    case "Kept":
      return status.place.kind === "server"
        ? "You can keep the files people send in your own S3-compatible bucket. You set it up on Lumkin's page"
        : `The files people send are kept in ${placeWords(status.place)}. You can change that on Lumkin's page`;
    case "Moving":
      return status.stopped === "no-room"
        ? `I'm waiting for room on ${placeWords(status.place)} to move your files. You can see how far it is on Lumkin's page`
        : status.stopped === "unavailable"
          ? "The bucket isn't answering, so I'll keep trying to move your files. You can see how far it is on Lumkin's page"
          : `Moving your files to ${placeWords(status.place)}. I'll tell you when it's done. You can see how far it is on Lumkin's page`;
    case "Moved":
      return `Your files are in ${placeWords(status.place)} now. ${status.lost > 0 ? `${status.lost} couldn't be moved, because the old copy was damaged or missing. ` : ""}Delete the old copies from ${placeWords(status.old)}? This can't be undone.`;
    case "Deleting":
      return deletingWords;
  }
};

export const cardFor = (
  { ask, local = null, files = null }: Asked,
  chatId: number,
  origin: string,
  pageLinked: "button" | "text" = "button",
): Card => {
  const { id } = ask;
  const notNow = { text: "Not now", callback_data: `no:${id}` };
  const page = `${origin}/asks/${id}`;

  if (ask.kind === "switch-model") {
    return {
      chat_id: chatId,
      text: escape(`${switchQuestion(ask.to)} It applies from your next message, in every thread.`),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[notNow, { text: "Switch", callback_data: `switch:${id}` }]],
      },
    };
  }
  if (ask.kind === "disconnect") {
    return {
      chat_id: chatId,
      text: escape(`${disconnectQuestion(ask.from)}${forgottenKey(ask.from)}`),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            notNow,
            {
              text: disconnectButton(ask.from),
              callback_data: `disconnect:${id}`,
            },
          ],
        ],
      },
    };
  }
  if (ask.kind === "permission") {
    const question = escape(permissionQuestion(ask));

    return {
      chat_id: chatId,
      text:
        pageLinked === "button"
          ? question
          : `${question}\n\nYou can allow it on Lumkin's page:\n\n<code>${escape(page)}</code>`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          pageLinked === "button" ? [notNow, { text: "Allow", url: page }] : [notNow],
        ],
      },
    };
  }
  if (ask.kind === "transcription" && local !== null && local._tag !== "DoesNotFit") {
    const { said, choose } = localWords(local);
    const cloudflare = `${page}#cloudflare`;
    const first: Button =
      choose === null
        ? { text: "Cancel", callback_data: `stop:${id}` }
        : { text: choose, callback_data: `download:${id}` };
    const written = `${said}\n\nOr use Cloudflare on Lumkin's page:\n\n<code>${escape(cloudflare)}</code>`;

    return {
      chat_id: chatId,
      text: pageLinked === "button" ? said : written,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          pageLinked === "button" ? [first, { text: "Use Cloudflare", url: cloudflare }] : [first],
          ...(choose === null ? [] : [[notNow]]),
        ],
      },
    };
  }
  if (ask.kind === "files" && files?._tag === "Moved") {
    return {
      chat_id: chatId,
      text: escape(filesWords(files)),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Keep them", callback_data: `no:${id}` },
            { text: "Delete them", callback_data: `clear:${id}` },
          ],
        ],
      },
    };
  }
  const needs =
    ask.kind === "search"
      ? moreSearchesWords
      : ask.kind === "machine"
        ? "You can add the machine from Lumkin's page"
        : ask.kind === "ios"
          ? "You can connect the Lumkin app from Lumkin's page"
          : ask.kind === "sign-ins"
            ? signInsWords
            : ask.kind === "invite"
              ? `The link to send ${escape(ask.name)} is on Lumkin's page`
              : ask.kind === "transcription"
                ? "I can't transcribe audio yet. You can turn that on from Lumkin's page"
                : ask.kind === "large-files"
                  ? "Telegram only lets bots download files up to 20 MB, unless you give me your Telegram API key. You set that up once on Lumkin's page"
                  : ask.kind === "files"
                    ? escape(filesWords(files ?? { _tag: "Kept", place: { kind: "server" } }))
                    : `I need ${needed[ask.kind]} for this. You set it up on Lumkin's page`;

  return pageLinked === "button"
    ? {
        chat_id: chatId,
        text: `${needs}.`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              notNow,
              {
                text:
                  ask.kind === "machine"
                    ? "Add it"
                    : ask.kind === "invite"
                      ? "Get the link"
                      : ask.kind === "sign-ins"
                        ? "See them"
                        : ask.kind === "files" && files !== null && files._tag !== "Kept"
                          ? "See it"
                          : "Set it up",
                url: page,
              },
            ],
          ],
        },
      }
    : {
        chat_id: chatId,
        text: `${needs}:\n\n<code>${escape(page)}</code>`,
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[notNow]] },
      };
};

const Sent = Schema.fromJsonString(
  Schema.Struct({
    text: Schema.String,
    reply_markup: Schema.Struct({
      inline_keyboard: Schema.Array(
        Schema.Array(
          Schema.Struct({ text: Schema.String, callback_data: Schema.optionalKey(Schema.String) }),
        ),
      ),
    }),
  }),
);

interface Answered {
  readonly payload: string;
  readonly accepted: boolean;
  readonly closed: boolean;
}

export const closedText = (card: Answered) => {
  const sent = Schema.decodeUnknownSync(Sent)(card.payload);
  const pressedWith = (answer: string) =>
    sent.reply_markup.inline_keyboard
      .flat()
      .some(({ callback_data }) => callback_data?.startsWith(`${answer}:`));
  const offered = (words: string) =>
    sent.reply_markup.inline_keyboard.flat().some(({ text }) => text === words);

  if (card.accepted && (pressedWith("download") || pressedWith("stop"))) {
    return "I can transcribe audio now.";
  }
  if (card.accepted && (pressedWith("clear") || sent.text.startsWith(deletingWords))) {
    return "The old copies of your files are deleted.";
  }
  const said = card.closed
    ? "Closed."
    : !card.accepted
      ? "Not now."
      : sent.text.startsWith(signInsWords)
        ? "Done."
        : pressedWith("switch")
          ? "Switched."
          : offered("Remove")
            ? "Removed."
            : sent.text.startsWith("Let me ")
              ? "Allowed."
              : offered("Turn off")
                ? "Turned off."
                : offered("Get the link")
                  ? "Joined."
                  : offered("See it")
                    ? "Done."
                    : pressedWith("disconnect")
                      ? "Disconnected."
                      : "Connected.";

  return `${sent.text}\n\n${said}`;
};

export const closedCard = (card: Answered, chatId: number): Card => ({
  chat_id: chatId,
  text: closedText(card),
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
    const said = `⚠️ ${escape(failure.said)}`;

    return pageLinked === "button"
      ? {
          chat_id: chatId,
          text: `${said} ${escape(words.failuresReconnectOnPageThen)}`,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[{ text: words.failuresReconnect, url: origin }]] },
        }
      : {
          chat_id: chatId,
          text: `${said} ${escape(words.failuresReconnectAtThen)}\n\n<code>${escape(origin)}</code>`,
          parse_mode: "HTML",
        };
  }
  const said = [
    why === null ? null : words.failuresNoReply,
    failure.said,
    failure.wait,
    failure.next,
  ]
    .filter((part) => part !== null)
    .join(" ");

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
  const said = [
    what,
    why === null ? null : failure.said,
    failure.wait,
    failure.reconnect === null ? null : words.failuresReconnectOnPage,
  ]
    .filter((part) => part !== null)
    .join(" ");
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
