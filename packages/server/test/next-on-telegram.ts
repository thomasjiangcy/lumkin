import { nextPart } from "#external/next.ts";
import { parts } from "#telegram/format.ts";

export const nextOnTelegram = (threadId: string, since?: number) =>
  nextPart(
    {
      provider: "telegram",
      parts: (markdown, { nooks, ...manner }) =>
        parts(markdown, nooks).map((part) => ({ ...part, ...manner })),
    },
    threadId,
    since,
  );
