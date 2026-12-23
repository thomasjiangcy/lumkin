import type { StoredFile } from "@lumkin/api/content.ts";
import { escape, type Part, sizeOf } from "./format.ts";

type File = typeof StoredFile.Type;

const nameOf = ({ name }: File) => name ?? "A file";

export const fileLost = (file: File): Part => ({
  html: `<b>${escape(nameOf(file))}</b> couldn't be sent. Ask for it again.`,
  plain: `${nameOf(file)} couldn't be sent. Ask for it again.`,
});

const linked = (file: File, link: string, words: string, note = ""): Part => {
  return {
    html: `<b>${escape(nameOf(file))}</b> · ${sizeOf(file.size)}\n<a href="${escape(link)}">${words}</a>${note && `\n${note}`}`,
    plain: `${nameOf(file)} · ${sizeOf(file.size)}\n${words}: ${link}${note && `\n${note}`}`,
  };
};

export const ownersLink = (file: File, origin: string) => {
  const link = new URL(`/download/${file.hash}`, origin);

  if (file.name !== undefined) {
    link.searchParams.set("name", file.name);
  }
  return linked(file, link.href, "Open in Lumkin");
};

export const groupsLink = (file: File, origin: string, token: string) =>
  linked(
    file,
    new URL(`/shared/${token}`, origin).href,
    "Download",
    "Anyone with this link can open it for 24 hours.",
  );
