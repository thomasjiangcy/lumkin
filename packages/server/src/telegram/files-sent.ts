import type { StoredFile } from "@lumkin/api/content.ts";
import type { Words } from "@lumkin/words/en.ts";
import { escape, type Part, sizeOf } from "./format.ts";

type File = typeof StoredFile.Type;

const nameOf = (words: Words, { name }: File) => name ?? words.telegramChatAFile;

export const fileLost = (words: Words, file: File): Part => {
  const name = nameOf(words, file);

  return {
    html: words.telegramChatFileNotSent({ name: `<b>${escape(name)}</b>` }),
    plain: words.telegramChatFileNotSent({ name }),
  };
};

const linked = (words: Words, file: File, link: string, open: string, note = ""): Part => {
  const name = nameOf(words, file);

  return {
    html: `<b>${escape(name)}</b> · ${sizeOf(file.size)}\n<a href="${escape(link)}">${escape(open)}</a>${note && `\n${escape(note)}`}`,
    plain: `${name} · ${sizeOf(file.size)}\n${open}\n${link}${note && `\n${note}`}`,
  };
};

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
