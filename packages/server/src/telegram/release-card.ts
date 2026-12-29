import type { Words } from "@lumkin/words/en.ts";
import { shortVersion } from "@lumkin/words/versions.ts";
import type { Card } from "#connections/telegram.ts";
import type { Notice } from "#releases/notices.ts";
import { isNewer } from "#releases/releases.ts";
import { escape } from "./format.ts";

const cardOf = (chatId: number, text: string): Card => ({
  chat_id: chatId,
  text,
  parse_mode: "HTML",
});

export const releaseText = (words: Words, version: string, news: ReadonlyArray<string>) =>
  [
    news.length === 0
      ? words.telegramChatNewVersion
      : [
          `${words.telegramChatNewVersion} ${words.releaseNews({ version: shortVersion(version) })}`,
          ...news.map((line) => `• ${line}`),
        ].join("\n"),
    words.telegramChatUpdateTakes,
  ]
    .map(escape)
    .join("\n\n");

export const releaseCard = (
  words: Words,
  { version, step }: Pick<Notice, "version" | "step">,
  running: string,
  text: string,
  chatId: number,
): Card => {
  if (step === "updating") {
    return cardOf(chatId, `${text}\n\n${words.telegramChatUpdating}`);
  }
  const failed = step === "failed";

  return {
    ...cardOf(
      chatId,
      failed ? escape(words.telegramChatUpdateFailed({ version: shortVersion(running) })) : text,
    ),
    reply_markup: {
      inline_keyboard: [
        [
          { text: words.buttonsNotNow, callback_data: `skip:${version}` },
          {
            text: failed ? words.buttonsTryAgain : words.releaseUpdate,
            callback_data: `update:${version}`,
          },
        ],
      ],
    },
  };
};

export const endedReleaseCard = (
  words: Words,
  version: string,
  running: string,
  text: string,
  chatId: number,
) =>
  cardOf(
    chatId,
    `${text}\n\n${
      isNewer(version, running)
        ? words.telegramChatNotNow
        : words.telegramChatUpdated({ version: shortVersion(running) })
    }`,
  );

export const pressedOnRelease = (data: string | undefined) => {
  const [, answer, version] = /^(update|skip):(\d+\.\d+\.\d+)$/.exec(data ?? "") ?? [];

  return version === undefined
    ? null
    : { answer: answer === "update" ? ("update" as const) : ("skip" as const), version };
};
