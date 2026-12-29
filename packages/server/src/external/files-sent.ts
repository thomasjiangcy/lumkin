import type { StoredFile } from "@lumkin/api/content.ts";
import type { Words } from "@lumkin/words/en.ts";
import { sizeOf } from "#files/size.ts";
import { saying, worded } from "./card.ts";

type File = typeof StoredFile.Type;

const nameOf = (words: Words, { name }: File) => name ?? words.telegramChatAFile;

export const fileLost = (words: Words, file: File) =>
  saying(
    ...worded((put) => words.telegramChatFileNotSent({ name: put({ bold: nameOf(words, file) }) })),
  );

const linked = (words: Words, file: File, link: string, open: string, note = "") =>
  saying(
    { bold: nameOf(words, file) },
    ` · ${sizeOf(file.size)}\n`,
    { link, text: open },
    ...(note === "" ? [] : [`\n${note}`]),
  );

export const ownersLink = (words: Words, file: File, origin: string) => {
  const link = new URL(`/download/${file.hash}`, origin);

  if (file.name !== undefined) {
    link.searchParams.set("name", file.name);
  }
  return linked(words, file, link.href, words.telegramChatOpenInLumkin);
};

export const groupsLink = (words: Words, file: File, origin: string, token: string) =>
  linked(
    words,
    file,
    new URL(`/shared/${token}`, origin).href,
    words.cardsDownload,
    words.telegramChatLinkLasts,
  );
