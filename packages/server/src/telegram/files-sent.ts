import type { StoredFile } from "@lumkin/api/content.ts";
import type { Audience } from "#external/threads.ts";
import { escape, type Part, sizeOf } from "./format.ts";

type File = typeof StoredFile.Type;

const nameOf = ({ name }: File) => name ?? "A file";

export const fileLost = (file: File): Part => ({
  html: `<b>${escape(nameOf(file))}</b> couldn't be sent. Ask for it again.`,
  plain: `${nameOf(file)} couldn't be sent. Ask for it again.`,
});

export const fileElsewhere = (file: File, audience: Audience, origin: string): Part => {
  const size = sizeOf(file.size);

  if (audience === "shared") {
    return {
      html: `<b>${escape(nameOf(file))}</b> · ${size}\nThis couldn't be sent here.`,
      plain: `${nameOf(file)} · ${size}\nThis couldn't be sent here.`,
    };
  }
  const link = new URL(`/download/${file.hash}`, origin);

  if (file.name !== undefined) {
    link.searchParams.set("name", file.name);
  }
  return {
    html: `<b>${escape(nameOf(file))}</b> · ${size}\n<a href="${escape(link.href)}">Open in Lumkin</a>`,
    plain: `${nameOf(file)} · ${size}\nOpen in Lumkin: ${link.href}`,
  };
};
