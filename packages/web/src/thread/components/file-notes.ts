import { maxUploadBytes } from "@lumkin/api";
import { awaitsFile, awaitsWords } from "@lumkin/api/content.ts";
import type { Attachment } from "#domain/thread.ts";
import { type Clock, timeOf } from "./clock.ts";
import { words } from "#words.ts";

export const tooLarge = words.filesTooLarge({ size: `${maxUploadBytes / 1024 ** 3} GB` });

export const missingWords = (file: Attachment, waiting: boolean) =>
  waiting && awaitsFile(file) ? words.filesDownloading : words.filesNotDownloaded;

export const aboutWords = (file: Attachment, waiting: boolean, clock: Clock) => {
  if (awaitsWords(file)) {
    return waiting ? words.filesListening : null;
  }
  const transcript = "hash" in file ? file.transcript : undefined;

  if (transcript === undefined) {
    return null;
  }
  if ("text" in transcript) {
    return transcript.text === "" ? words.filesNoWords : null;
  }
  const { missing, until } = transcript;

  if (missing === "not-connected") {
    return words.filesNotListened;
  }
  if (missing === "used-up" && until === undefined) {
    return words.filesLimitReached;
  }
  return until !== undefined && until > clock.now
    ? words.filesCannotListenUntil({ time: timeOf(until, clock) })
    : words.filesCouldNotListen;
};
