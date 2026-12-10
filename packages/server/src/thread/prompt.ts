import { Prompt, Tool as AiTool, Toolkit } from "effect/ai";

import type { Content, File } from "@lumkin/api/content.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { formatPage } from "#tools/pages.ts";
import { type Loaded, workspacePath } from "./attachments.ts";
import type { Event } from "./events.ts";

type ToolCall = { readonly id: string; readonly name: string };
type ToolResult = { readonly content: typeof Content.Type; readonly isError: boolean };

const nameOf = ({ name, mediaType, size }: typeof File.Type) =>
  `${name === undefined ? "A file" : `The file "${name}"`} (${mediaType}, ${size} bytes)`;

const describeFile = (file: typeof File.Type) => `${nameOf(file)} can't be shown yet.`;

/**
 * A file as the model is given it, under its name: itself, a page of its text, or the name alone.
 * With a `workspace`, it's also told where the file's copy is, to read on or work with.
 */
const fileParts = (
  file: typeof File.Type,
  files: Loaded,
  workspace: boolean,
): Array<Prompt.UserMessagePartEncoded> => {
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
      text: workspace ? `${nameOf(file)} is at ${workspacePath(file)}.` : describeFile(file),
    },
  ];
};

/** Where a turn was stopped. Without it, the model would take what it was doing as still to do. */
export const stoppedNote =
  "[You were stopped here, before you finished. Don't carry on with it unless asked.]";

/** Why a call has no result, as the model is told. */
export const notRun = {
  wroteAgain: "Not run, because the owner wrote again first. Call it again if it still fits.",
  stopped: "Not run, because the owner stopped you.",
  failed: "Not run, because the turn failed.",
  unknown: "This tool was not run.",
};

/** How the tools are described to the provider. Lumkin runs them itself. */
export const toToolkit = (tools: ReadonlyArray<RegisteredTool>) =>
  Toolkit.make(
    ...tools.map(({ name, description, parameters }) =>
      AiTool.make(name, { description, parameters }),
    ),
  );

/**
 * The owner's message, between tags that say its id, so the model can name it. The tags go on the
 * text at either end, if there is some, so that words alone stay one part.
 */
const tagged = (
  id: number,
  parts: ReadonlyArray<Prompt.UserMessagePartEncoded>,
): Array<Prompt.UserMessagePartEncoded> => {
  const open = `<message id="${id}">`;
  const close = "</message>";
  const wrapped = [...parts];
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

/** The thread a prompt is for, when it isn't main, and the event in main it forks from. */
export type Fork = { readonly threadId: number; readonly parentEventId: number };

const forkNote = (events: ReadonlyArray<Event>, { parentEventId }: Fork) => {
  const parent = events.find(({ id }) => id === parentEventId);
  const asked = events.findLast(({ id, type }) => type === "input" && id <= parentEventId);
  const from =
    parent?.type === "input" ? `message ${parent.id}` : `your reply to message ${asked?.id}`;

  return `You're in a thread forked from ${from}. reply_in_thread doesn't work here.`;
};

/** How the summary of what came before the latest compaction is put to the model. */
export const summarised = (summary: string) =>
  "Earlier parts of this thread were summarised as follows. Treat the summary as what " +
  `happened before, not as new requests.\n\n<summary>\n${summary}\n</summary>`;

const toText = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : describeFile(part)));

/** A tool's result with files, as the model is shown it: its words, and each file it can be given. */
const modelOutput = (content: typeof Content.Type, files: Loaded) =>
  content.some((part) => part.type === "file")
    ? content.map((part): Prompt.TextPartEncoded | Prompt.FilePartEncoded => {
        if (part.type === "text") {
          return part;
        }

        const loaded = files.get(part.hash);

        return loaded instanceof Uint8Array
          ? {
              type: "file",
              mediaType: part.mediaType,
              data: loaded,
              ...(part.name === undefined ? {} : { fileName: part.name }),
            }
          : { type: "text", text: describeFile(part) };
      })
    : undefined;

/**
 * What the model sees of the log: the summary from the latest compaction, if there is one, and the
 * events it didn't cover.
 */
export const inPrompt = (events: ReadonlyArray<Event>) => {
  const latest = events.findLast((event) => event.type === "compacted");

  return {
    summary: latest?.data.summary,
    kept: events.filter(
      (event) =>
        event.type !== "compacted" && (latest === undefined || event.id > latest.data.upTo),
    ),
  };
};

/**
 * What the model is sent, built from the log alone. `ask`, if given, is added last as the owner's,
 * as when asking for a summary. In a thread, a note says so where main's part ends.
 */
export const buildPrompt = (
  events: ReadonlyArray<Event>,
  instructions: string,
  {
    ask,
    files = new Map(),
    workspace = false,
    fork,
  }: {
    readonly ask?: string;
    readonly files?: Loaded;
    readonly workspace?: boolean;
    readonly fork?: Fork | undefined;
  } = {},
): Prompt.Prompt => {
  const messages: Array<Prompt.MessageEncoded> = [{ role: "system", content: instructions }];
  let calls: ReadonlyArray<ToolCall> = [];
  const started = new Set<string>();
  const results = new Map<string, ToolResult>();
  let lastUser: { role: "user"; content: Array<Prompt.UserMessagePartEncoded> } | undefined;

  // Next to each other, they are one message, since some providers refuse two in a row.
  const addUser = (parts: ReadonlyArray<Prompt.UserMessagePartEncoded>) => {
    if (lastUser !== undefined && messages.at(-1) === lastUser) {
      lastUser.content.push(...parts);
    } else {
      lastUser = { role: "user", content: [...parts] };
      messages.push(lastUser);
    }
  };

  // Providers refuse a thread that goes on before every tool call has a result.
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
            event.id,
            event.data.content.flatMap((part): Array<Prompt.UserMessagePartEncoded> =>
              part.type === "text" ? [part] : fileParts(part, files, workspace),
            ),
          ),
        );
        break;
      }
      case "model-responded": {
        const { content, stopReason } = event.data;

        // Kept in the log, but not sent to a model again.
        if (stopReason === "error" || stopReason === "aborted") {
          break;
        }

        answerCalls();
        // Each provider reads only its own key of `options`, so data meant for another is ignored.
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
      case "turn-finished": {
        if (event.data.reason === "stopped") {
          answerCalls(notRun.stopped);
          addUser([{ type: "text", text: stoppedNote }]);
        } else if (event.data.reason === "failed") {
          answerCalls(notRun.failed);
        }
        break;
      }
      case "compacted": {
        // Its summary is already at the start.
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
