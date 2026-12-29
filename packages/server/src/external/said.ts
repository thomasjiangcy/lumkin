import type { Message } from "./channel.ts";

export const isReadable = ({ enclosed }: Message) =>
  enclosed === undefined || enclosed.described !== undefined;

export const said = ({ text, enclosed }: Message) =>
  enclosed === undefined
    ? text
    : `[sent ${enclosed.described ?? "a message Lumkin can't read yet"}]${text === "" ? "" : ` ${text}`}`;

export const isFromPerson = ({ from }: Message) => from?.is === "person";

export const addressesLumkin = ({ tagsLumkin, repliesTo }: Message) =>
  tagsLumkin ||
  (repliesTo !== undefined && "message" in repliesTo && repliesTo.message.from?.is === "lumkin");
