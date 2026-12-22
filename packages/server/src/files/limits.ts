import type { MissingFile } from "@lumkin/api/content.ts";

const megabyte = 1024 ** 2;

const limits: Readonly<Record<string, { readonly name: string; readonly megabytes: number }>> = {
  telegram: { name: "Telegram", megabytes: 20 },
};

export const whyTooLarge = ({ size, origin }: typeof MissingFile.Type) => {
  const limit = limits[origin.source];

  return limit === undefined || size === undefined || size <= limit.megabytes * megabyte
    ? undefined
    : `is too large to get from ${limit.name}, which gives Lumkin files up to ${limit.megabytes} MB. Ask the owner to attach it on Lumkin's page instead.`;
};
