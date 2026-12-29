import type { Words } from "@lumkin/words/en.ts";
import { shortVersion } from "@lumkin/words/versions.ts";
import type { Notice } from "#releases/notices.ts";
import { isNewer } from "#releases/releases.ts";
import { type Card, saying } from "./card.ts";

export const releaseText = (words: Words, version: string, news: ReadonlyArray<string>) =>
  [
    news.length === 0
      ? words.channelNewVersion
      : [
          `${words.channelNewVersion} ${words.releaseNews({ version: shortVersion(version) })}`,
          ...news.map((line) => `• ${line}`),
        ].join("\n"),
    words.channelUpdateTakes,
  ].join("\n\n");

export const releaseCard = (
  words: Words,
  { version, step }: Pick<Notice, "version" | "step">,
  running: string,
  text: string,
): Card => {
  if (step === "updating") {
    return saying(`${text}\n\n${words.channelUpdating}`);
  }
  const failed = step === "failed";

  return {
    text: [failed ? words.channelUpdateFailed({ version: shortVersion(running) }) : text],
    buttons: [
      [
        { text: words.buttonsNotNow, press: `skip:${version}` },
        {
          text: failed ? words.buttonsTryAgain : words.releaseUpdate,
          press: `update:${version}`,
        },
      ],
    ],
  };
};

export const endedReleaseCard = (words: Words, version: string, running: string, text: string) =>
  saying(
    `${text}\n\n${
      isNewer(version, running)
        ? words.channelNotNow
        : words.channelUpdated({ version: shortVersion(running) })
    }`,
  );
