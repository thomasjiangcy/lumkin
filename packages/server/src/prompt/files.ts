import { DateTime } from "effect";
import type { Prompt } from "effect/ai";

import {
  canTranscribe,
  type Content,
  type File,
  isVideo,
  lengthOf,
  type MissingFile,
  type StoredFile,
} from "@lumkin/api/content.ts";
import { workspacePath } from "#files/workspace-path.ts";
import type { Loaded } from "#thread/attachments.ts";
import { formatPage } from "#tools/pages.ts";
import { untagged } from "./tag.ts";
import { notOpened, notTranscribed } from "./texts.ts";

const nameOf = ({ name, mediaType, size, seconds, recorded }: typeof File.Type) =>
  `${recorded === true ? "A recorded message" : name === undefined ? "A file" : `The file "${name}"`} (${mediaType}, ${seconds === undefined ? "" : `${lengthOf(seconds)} long, `}${size === undefined ? "size unknown" : `${size} bytes`})`;

const fetchCall = (messageId: number) => `thread__fetch_files({"from_messages":[${messageId}]})`;

const transcribeCall = (messageId: number) =>
  `thread__transcribe({"from_messages":[${messageId}]})`;

const notDownloaded = (messageId?: number) =>
  `isn't downloaded yet.${messageId === undefined ? "" : ` To try again: ${fetchCall(messageId)}`}`;

const tooLarge = (limit: number) =>
  `is too large. Lumkin takes files up to ${Math.floor(limit / 1024 ** 3)} GB.`;

const missing = (file: typeof MissingFile.Type, messageId?: number) =>
  `${nameOf(file)} ${file.overLimit === undefined ? notDownloaded(messageId) : tooLarge(file.overLimit)}`;

const watchCall = (file: typeof StoredFile.Type) =>
  `workspace__watch(${JSON.stringify({ path: workspacePath(file) })})`;

export const transcribed = (
  file: typeof StoredFile.Type,
  transcript: NonNullable<(typeof StoredFile.Type)["transcript"]>,
  workspace: boolean,
) => {
  const head = `${nameOf(file)}${workspace ? `, at ${workspacePath(file)}` : ""}`;

  const see = workspace && isVideo(file.mediaType) ? ` To see it: ${watchCall(file)}.` : "";

  return "missing" in transcript
    ? `${head}.${see} ${notTranscribed[transcript.missing]}${transcript.until === undefined ? "" : ` It works again from ${DateTime.formatIso(DateTime.makeUnsafe(transcript.until))}.`}`
    : transcript.text === ""
      ? `${head}.${see} No speech was heard in it.`
      : `${head}${see === "" ? "," : `.${see} What's said in it,`} transcribed automatically:\n${untagged(transcript.text)}`;
};

const describeFile = (file: typeof File.Type) =>
  "hash" in file && file.transcript !== undefined
    ? transcribed(file, file.transcript, false)
    : "hash" in file
      ? `${nameOf(file)} ${canTranscribe(file.mediaType) ? "hasn't been transcribed" : "can't be shown yet"}.`
      : missing(file);

type Contents = ReturnType<Loaded["get"]>;

const shownPart = (file: typeof StoredFile.Type, loaded: Contents) => {
  const shown =
    loaded instanceof Uint8Array
      ? { mediaType: file.mediaType, data: loaded }
      : typeof loaded === "object" && "jpeg" in loaded
        ? { mediaType: "image/jpeg", data: loaded.jpeg }
        : undefined;

  return shown === undefined
    ? undefined
    : {
        type: "file" as const,
        ...shown,
        ...(file.name === undefined ? {} : { fileName: file.name }),
      };
};

const isPage = (loaded: Contents) => typeof loaded === "object" && "lines" in loaded;

const storedParts = (
  file: typeof StoredFile.Type,
  files: Loaded,
  workspace: boolean,
  messageId?: number,
): Array<Prompt.UserMessagePartEncoded> => {
  if (file.transcript !== undefined) {
    const again =
      messageId !== undefined &&
      "missing" in file.transcript &&
      file.transcript.missing !== "unusable"
        ? ` ${file.transcript.missing === "not-connected" ? "Once it's on" : "To try again"}: ${transcribeCall(messageId)}`
        : "";

    return [{ type: "text", text: `${transcribed(file, file.transcript, workspace)}${again}` }];
  }
  if (canTranscribe(file.mediaType)) {
    const head = `${nameOf(file)}${workspace ? `, at ${workspacePath(file)}` : ""}.`;

    return [
      {
        type: "text",
        text:
          workspace && isVideo(file.mediaType)
            ? `${head} To see it, and get what's said in it: ${watchCall(file)}`
            : messageId === undefined
              ? head
              : `${head} To get what's said in it: ${transcribeCall(messageId)}`,
      },
    ];
  }
  const loaded = files.get(file.hash);
  const shown = shownPart(file, loaded);
  const at = workspace ? `, at ${workspacePath(file)}` : "";

  if (shown !== undefined) {
    const smaller = shown.data === loaded ? "" : ", shown smaller than it is";

    return [{ type: "text", text: `${nameOf(file)}${at}${smaller}:` }, shown];
  }

  if (loaded === "unopened") {
    return [
      {
        type: "text",
        text: `${nameOf(file)}${workspace ? `${at},` : ""} ${notOpened}`,
      },
    ];
  }

  if (isPage(loaded)) {
    const text =
      loaded.next === undefined || workspace
        ? formatPage(loaded)
        : `${loaded.lines.join("\n")}\n[Lines 1–${loaded.next - 1} shown. The rest can't be shown yet.]`;

    return [{ type: "text", text: `${nameOf(file)}${at}:\n${text}` }];
  }

  return [
    {
      type: "text",
      text: !workspace ? describeFile(file) : `${nameOf(file)} is at ${workspacePath(file)}.`,
    },
  ];
};

export const fileParts = (
  file: typeof File.Type,
  files: Loaded,
  workspace: boolean,
  messageId?: number,
): Array<Prompt.UserMessagePartEncoded> =>
  "hash" in file
    ? storedParts(file, files, workspace, messageId)
    : [{ type: "text", text: missing(file, messageId) }];

export const textOf = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : describeFile(part)));

export const partsOf = (content: typeof Content.Type, files: Loaded) =>
  content.some((part) => part.type === "file")
    ? content.flatMap((part): Array<Prompt.TextPartEncoded | Prompt.FilePartEncoded> => {
        if (part.type === "text") {
          return [part];
        }
        const loaded = "hash" in part ? files.get(part.hash) : undefined;
        const shown = "hash" in part ? shownPart(part, loaded) : undefined;

        return shown !== undefined
          ? [shown]
          : loaded === undefined || loaded === "named"
            ? [{ type: "text", text: describeFile(part) }]
            : fileParts(part, files, false);
      })
    : undefined;
