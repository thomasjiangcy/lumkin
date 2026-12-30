import { nextPart } from "#external/next.ts";
import { readMessage } from "#telegram/message.ts";
import { parts } from "#telegram/format.ts";

export const nextOnTelegram = (threadId: string, since?: number) =>
  nextPart(
    {
      provider: "telegram",
      sendsSilently: true,
      read: (payload) => readMessage("lumkin_bot", payload),
      parts: (markdown, { nooks, tags, ...manner }) =>
        parts(markdown, nooks, tags).map((part) => ({ ...part, ...manner })),
    },
    threadId,
    since,
  );
