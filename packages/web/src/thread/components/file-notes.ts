import { maxUploadBytes } from "@lumkin/api";
import { awaitsWords } from "@lumkin/api/content.ts";
import type { Attachment } from "#domain/thread.ts";
import { type Clock, timeOf } from "./clock.ts";

export const tooLarge = `Too large: at most ${maxUploadBytes / 1024 ** 3} GB`;

export const aboutWords = (file: Attachment, waiting: boolean, clock: Clock) => {
  if (awaitsWords(file)) {
    return waiting ? "Listening…" : null;
  }
  const transcript = "hash" in file ? file.transcript : undefined;

  if (transcript === undefined) {
    return null;
  }
  if ("text" in transcript) {
    return transcript.text === "" ? "No words in this" : null;
  }
  const { missing, until } = transcript;

  if (missing === "not-connected") {
    return "Not listened to yet";
  }
  if (missing === "used-up" && until === undefined) {
    return "Limit reached";
  }
  return until !== undefined && until > clock.now
    ? `Can't listen until ${timeOf(until, clock)}`
    : "Couldn't be listened to";
};
