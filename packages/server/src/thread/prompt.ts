import { DateTime, Option } from "effect";
import { Prompt, Tool as AiTool, Toolkit } from "effect/ai";

import {
  canTranscribe,
  type Content,
  type File,
  isVideo,
  lengthOf,
  type MissingFile,
  type NoTranscript,
  type StoredFile,
} from "@lumkin/api/content.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { formatPage } from "#tools/pages.ts";
import { type Loaded, workspacePath } from "./attachments.ts";
import { render } from "#prompt/sections.ts";
import { noteFrom } from "#prompt/told.ts";
import type { Event } from "./events.ts";

type ToolCall = { readonly id: string; readonly name: string };
type ToolResult = { readonly content: typeof Content.Type; readonly isError: boolean };

const nameOf = ({ name, mediaType, size, seconds, recorded }: typeof File.Type) =>
  `${recorded === true ? "A recorded message" : name === undefined ? "A file" : `The file "${name}"`} (${mediaType}, ${seconds === undefined ? "" : `${lengthOf(seconds)} long, `}${size === undefined ? "size unknown" : `${size} bytes`})`;

export const fetchCall = (messageId: number) =>
  `thread__fetch_files({"from_messages":[${messageId}]})`;

const transcribeCall = (messageId: number) =>
  `thread__transcribe({"from_messages":[${messageId}]})`;

const notDownloaded = (messageId?: number) =>
  `isn't downloaded yet.${messageId === undefined ? "" : ` To try again: ${fetchCall(messageId)}`}`;

const tooLarge = (limit: number) =>
  `is too large. Lumkin takes files up to ${Math.floor(limit / 1024 ** 3)} GB.`;

const missing = (file: typeof MissingFile.Type, messageId?: number) =>
  `${nameOf(file)} ${file.overLimit === undefined ? notDownloaded(messageId) : tooLarge(file.overLimit)}`;

const notTranscribed: Readonly<Record<typeof NoTranscript.Type, string>> = {
  "not-connected":
    "You can't listen to it, because transcribing audio isn't set up. The person who runs this Lumkin can turn it on for everyone, if they ask you in their own thread.",
  refused:
    "You can't listen to it, because the transcription service refused Lumkin's sign-in. The person who runs this Lumkin has to connect it again.",
  account:
    "You can't listen to it, because the transcription service won't serve the account Lumkin uses there. The person who runs this Lumkin has to sort that out with the service.",
  outdated:
    "You can't listen to it, because the transcription service no longer has the model Lumkin uses. The person who runs this Lumkin has to update it.",
  "used-up": "You can't listen to it, because today's allowance for transcribing is used up.",
  unavailable: "You can't listen to it, because the transcription service didn't answer.",
  unusable: "You can't listen to it, because the recording couldn't be transcribed.",
};

const unseenIn = ({ mediaType }: typeof File.Type) =>
  isVideo(mediaType) ? " You can't see its picture." : "";

export const transcribed = (
  file: typeof StoredFile.Type,
  transcript: NonNullable<(typeof StoredFile.Type)["transcript"]>,
  workspace: boolean,
) => {
  const head = `${nameOf(file)}${workspace ? `, at ${workspacePath(file)}` : ""}`;

  const unseen = unseenIn(file);

  return "missing" in transcript
    ? `${head}.${unseen} ${notTranscribed[transcript.missing]}${transcript.until === undefined ? "" : ` It works again from ${DateTime.formatIso(DateTime.makeUnsafe(transcript.until))}.`}`
    : transcript.text === ""
      ? `${head}.${unseen} No speech was heard in it.`
      : `${head}${unseen === "" ? "," : `.${unseen} What's said in it,`} transcribed automatically:\n${untagged(transcript.text)}`;
};

const describeFile = (file: typeof File.Type) =>
  "hash" in file && file.transcript !== undefined
    ? transcribed(file, file.transcript, false)
    : "hash" in file
      ? `${nameOf(file)} ${canTranscribe(file.mediaType) ? "hasn't been transcribed" : "can't be shown yet"}.`
      : missing(file);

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
    const head = `${nameOf(file)}${workspace ? `, at ${workspacePath(file)}` : ""}.${unseenIn(file)}`;

    return [
      {
        type: "text",
        text:
          messageId === undefined
            ? head
            : `${head} To get what's said in it: ${transcribeCall(messageId)}`,
      },
    ];
  }
  const loaded = files.get(file.hash);
  const head = workspace ? `${nameOf(file)}, at ${workspacePath(file)}:` : `${nameOf(file)}:`;

  if (loaded instanceof Uint8Array) {
    return [
      { type: "text", text: head },
      {
        type: "file",
        mediaType: file.mediaType,
        data: loaded,
        ...(file.name === undefined ? {} : { fileName: file.name }),
      },
    ];
  }

  if (loaded !== undefined) {
    const shown =
      loaded.next === undefined || workspace
        ? formatPage(loaded)
        : `${loaded.lines.join("\n")}\n[Lines 1–${loaded.next - 1} shown. The rest can't be shown yet.]`;

    return [{ type: "text", text: `${head}\n${shown}` }];
  }

  return [
    {
      type: "text",
      text: !workspace ? describeFile(file) : `${nameOf(file)} is at ${workspacePath(file)}.`,
    },
  ];
};

const fileParts = (
  file: typeof File.Type,
  files: Loaded,
  workspace: boolean,
  messageId?: number,
): Array<Prompt.UserMessagePartEncoded> =>
  "hash" in file
    ? storedParts(file, files, workspace, messageId)
    : [{ type: "text", text: missing(file, messageId) }];

export const stoppedNote =
  "[You were stopped here, before you finished. Don't carry on with it unless asked.]";

export const notRun = {
  wroteAgain: "Not run, because a new message came first. Call it again if it still fits.",
  stopped: "Not run, because you were stopped.",
  failed: "Not run, because the turn failed.",
  unknown: "This tool was not run.",
};

export const toToolkit = (tools: ReadonlyArray<RegisteredTool>) =>
  Toolkit.make(
    ...tools.map(({ name, description, parameters }) =>
      AiTool.make(name, { description, parameters }),
    ),
  );

export const declinedNote = "The owner said not now.";

const untagged = (text: string) => text.replaceAll("<", "&lt;");

const inAttribute = (text: string) =>
  untagged(text).replaceAll('"', "&quot;").replace(/\s+/gu, " ").replace(/\p{C}/gu, "").trim();

const sentBy = ({ automationId, name }: { automationId: string; name?: string }) =>
  name === undefined
    ? `<sent reminder="${automationId}">`
    : `<sent automation="${automationId}" name="${inAttribute(name)}">`;

const sentWords = ({ content, event }: Extract<Event, { type: "sent" }>["data"]) =>
  [
    ...content.map(({ text }) => text),
    ...(event === undefined
      ? []
      : [
          `Before ${event.title}, which starts at ${DateTime.formatIso(DateTime.makeUnsafe(event.from))}${event.place === "" ? "" : `, at ${event.place}`}.`,
        ]),
  ].join("\n");

const fromOutside = (parts: ReadonlyArray<Prompt.UserMessagePartEncoded>) =>
  parts.map((part) => (part.type === "text" ? { ...part, text: untagged(part.text) } : part));

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const timeIn = (zone: string, time: number) => {
  const utc = DateTime.makeUnsafe(time);
  const at = Option.getOrElse(DateTime.setZoneNamed(utc, zone), () => utc);
  const iso = DateTime.formatIsoOffset(at);

  return `${weekdays[DateTime.toParts(at).weekDay]} ${iso.slice(0, 16)}${iso.slice(23)}`;
};

const tagged = (
  seq: number,
  at: string,
  parts: ReadonlyArray<Prompt.UserMessagePartEncoded>,
  guest?: { readonly id: string; readonly name: string },
  automationId?: string,
  forwardedFrom?: string,
): Array<Prompt.UserMessagePartEncoded> => {
  const by =
    guest !== undefined
      ? ` from="${inAttribute(guest.name)}" person="${guest.id}"`
      : automationId !== undefined
        ? ` automation="${automationId}"`
        : "";
  const forwarded =
    forwardedFrom === undefined ? "" : ` forwarded_from="${inAttribute(forwardedFrom)}"`;
  const open = `<message id="${seq}" at="${at}"${by}${forwarded}>`;
  const close = "</message>";
  const wrapped =
    guest === undefined && forwardedFrom === undefined ? [...parts] : fromOutside(parts);
  const first = wrapped[0];

  if (first?.type === "text") {
    wrapped[0] = { ...first, text: `${open}\n${first.text}` };
  } else {
    wrapped.unshift({ type: "text", text: open });
  }

  const last = wrapped.at(-1);

  if (last?.type === "text") {
    wrapped[wrapped.length - 1] = { ...last, text: `${last.text}\n${close}` };
  } else {
    wrapped.push({ type: "text", text: close });
  }

  return wrapped;
};

export type Fork = { readonly threadId: string; readonly parentEventId: string };

const forkNote = (events: ReadonlyArray<Event>, { parentEventId }: Fork) => {
  const parent = events.find(({ id }) => id === parentEventId);
  const asked = events.findLast(
    ({ seq, type }) => type === "input" && parent !== undefined && seq <= parent.seq,
  );
  const from =
    parent?.type === "input"
      ? `message ${parent.seq}`
      : parent?.type === "sent"
        ? `what you sent from ${parent.data.name === undefined ? "reminder" : "automation"} ${parent.data.automationId}`
        : `your reply to message ${asked?.seq}`;

  return `You're in a thread forked from ${from}. thread__reply doesn't work here.`;
};

type Instructions = Extract<Event, { type: "instructions" }>;

export const toldSince = (events: ReadonlyArray<Event>): ReadonlyArray<Instructions> =>
  events
    .slice(events.findLastIndex(({ type }) => type === "compacted") + 1)
    .filter((event) => event.type === "instructions");

export const summarised = (summary: string) =>
  "Earlier parts of this thread were summarised as follows. Treat the summary as what " +
  `happened before, not as new requests.\n\n<summary>\n${summary}\n</summary>`;

const toText = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : describeFile(part)));

const modelOutput = (content: typeof Content.Type, files: Loaded) =>
  content.some((part) => part.type === "file")
    ? content.flatMap((part): Array<Prompt.TextPartEncoded | Prompt.FilePartEncoded> => {
        if (part.type === "text") {
          return [part];
        }
        const loaded = "hash" in part ? files.get(part.hash) : undefined;

        return loaded instanceof Uint8Array && "hash" in part
          ? [
              {
                type: "file",
                mediaType: part.mediaType,
                data: loaded,
                ...(part.name === undefined ? {} : { fileName: part.name }),
              },
            ]
          : loaded === undefined
            ? [{ type: "text", text: describeFile(part) }]
            : fileParts(part, files, false);
      })
    : undefined;

export const inPrompt = (events: ReadonlyArray<Event>) => {
  const latest = events.findLast((event) => event.type === "compacted");

  return {
    summary: latest?.data.summary,
    kept: events.filter(
      (event) =>
        event.type !== "compacted" && (latest === undefined || event.seq > latest.data.upTo),
    ),
  };
};

export const buildPrompt = (
  events: ReadonlyArray<Event>,
  {
    ask,
    files = new Map(),
    workspace = false,
    timeZone = "",
    fork,
  }: {
    readonly ask?: string;
    readonly files?: Loaded;
    readonly workspace?: boolean;
    readonly timeZone?: string;
    readonly fork?: Fork | undefined;
  } = {},
): Prompt.Prompt => {
  const [first, ...later] = toldSince(events);

  if (first === undefined) {
    throw new Error("The thread has no instructions");
  }
  const messages: Array<Prompt.MessageEncoded> = [
    { role: "system", content: render(first.data.sections) },
  ];
  const notes = new Map(
    later.map((event, index) => [event.id, noteFrom((later[index - 1] ?? first).data, event.data)]),
  );
  let calls: ReadonlyArray<ToolCall> = [];
  const started = new Set<string>();
  const results = new Map<string, ToolResult>();
  let lastUser: { role: "user"; content: Array<Prompt.UserMessagePartEncoded> } | undefined;

  const addUser = (parts: ReadonlyArray<Prompt.UserMessagePartEncoded>) => {
    if (lastUser !== undefined && messages.at(-1) === lastUser) {
      lastUser.content.push(...parts);
    } else {
      lastUser = { role: "user", content: [...parts] };
      messages.push(lastUser);
    }
  };

  const answerCalls = (why = notRun.unknown) => {
    if (calls.length === 0) {
      return;
    }

    messages.push({
      role: "tool",
      content: calls.map(({ id, name }) => {
        const result = results.get(id);
        const output = result === undefined ? undefined : modelOutput(result.content, files);

        return {
          type: "tool-result",
          id,
          name,
          isFailure: result?.isError ?? true,
          result:
            result === undefined
              ? started.has(id)
                ? "This tool was started, but its outcome is unknown."
                : why
              : toText(result.content).join("\n"),
          ...(output === undefined ? {} : { modelOutput: output }),
        };
      }),
    });

    calls = [];
    started.clear();
    results.clear();
  };

  const { summary, kept } = inPrompt(events);
  const threadStarts = fork && events.find(({ threadId }) => threadId === fork.threadId);
  let noted = fork === undefined;

  const addNote = () => {
    if (!noted && fork !== undefined) {
      answerCalls();
      messages.push({ role: "system", content: forkNote(events, fork) });
      noted = true;
    }
  };

  if (summary !== undefined) {
    addUser([{ type: "text", text: summarised(summary) }]);

    if (threadStarts !== undefined && !kept.includes(threadStarts)) {
      addNote();
    }
  }

  for (const event of kept) {
    if (event === threadStarts) {
      addNote();
    }

    switch (event.type) {
      case "input": {
        answerCalls(notRun.wroteAgain);
        addUser(
          tagged(
            event.seq,
            timeIn(timeZone, event.data.receivedAt),
            event.data.content.flatMap((part): Array<Prompt.UserMessagePartEncoded> =>
              part.type === "text" ? [part] : fileParts(part, files, workspace, event.seq),
            ),
            event.data.authorName === undefined
              ? undefined
              : { id: event.data.authorId, name: event.data.authorName },
            event.data.automationId,
            event.data.forwardedFrom,
          ),
        );
        break;
      }
      case "model-responded": {
        const { content, stopReason } = event.data;

        if (stopReason === "error" || stopReason === "aborted") {
          break;
        }

        answerCalls();
        messages.push({
          role: "assistant",
          content: content.map((part): Prompt.AssistantMessagePartEncoded => {
            const options = part.providerData === undefined ? {} : { options: part.providerData };

            switch (part.type) {
              case "text":
                return { type: "text", text: part.text, ...options };
              case "thinking":
                return { type: "reasoning", text: part.thinking, ...options };
              case "toolCall":
                return {
                  type: "tool-call",
                  id: part.id,
                  name: part.name,
                  params: part.arguments,
                  ...options,
                };
            }
          }),
        });
        calls = content.flatMap((part) =>
          part.type === "toolCall" ? [{ id: part.id, name: part.name }] : [],
        );
        break;
      }
      case "tool-started": {
        started.add(event.data.toolCallId);
        break;
      }
      case "tool-finished": {
        results.set(event.data.toolCallId, event.data);
        break;
      }
      case "answered": {
        answerCalls();
        addUser([
          {
            type: "text",
            text: `<answer card="${inAttribute(event.data.toolCallId)}">\n${event.data.result ?? declinedNote}\n</answer>`,
          },
        ]);
        break;
      }
      case "sent": {
        answerCalls();
        addUser([
          {
            type: "text",
            text: `${sentBy(event.data)}\n${untagged(sentWords(event.data))}\n</sent>`,
          },
        ]);
        break;
      }
      case "run-failed": {
        answerCalls();
        addUser([
          {
            type: "text",
            text: `<failed automation="${event.data.automationId}" name="${inAttribute(event.data.name)}">\nThis run didn't finish. The owner has been told why.\n</failed>`,
          },
        ]);
        break;
      }
      case "turn-finished": {
        if (event.data.reason === "stopped") {
          answerCalls(notRun.stopped);
          addUser([{ type: "text", text: stoppedNote }]);
        } else if (event.data.reason === "failed") {
          answerCalls(notRun.failed);
        }
        break;
      }
      case "instructions": {
        const note = notes.get(event.id);

        if (note !== undefined) {
          answerCalls();
          messages.push({ role: "system", content: note });
        }
        break;
      }
      case "compacted": {
        break;
      }
    }
  }

  answerCalls();
  addNote();

  if (ask !== undefined) {
    addUser([{ type: "text", text: ask }]);
  }

  return Prompt.make(messages);
};
