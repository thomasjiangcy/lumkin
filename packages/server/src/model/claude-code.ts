import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import type { Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Context, Duration, Effect, Exit, Fiber, Layer, Queue, Stream } from "effect";
import { AiError, LanguageModel, type Prompt, type Response } from "effect/ai";

import { ClaudeCode } from "#connections/claude-code.ts";
import { dataDirectory } from "#database/database.ts";
import { Model } from "./model.ts";

/** The thread a step works on, for a model that keeps a conversation for each. */
export class CurrentThread extends Context.Service<CurrentThread, number>()(
  "lumkin/CurrentThread",
) {}

/** Where a reply came from in Claude Code, and what its conversation had seen by then. */
interface Mark {
  readonly session: string;
  readonly uuid: string;
  readonly seen: string;
}

const markKey = "claudeCode";
const idleFor = Duration.minutes(5);

// Claude Code answers as Lumkin's model, so nothing of its own setup or extra traffic comes along.
const isolation = {
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  CLAUDE_CODE_SESSION_NAME: "lumkin",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1",
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
  CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1",
  ENABLE_TOOL_SEARCH: "false",
  DISABLE_TELEMETRY: "1",
  DISABLE_ERROR_REPORTING: "1",
};

const asLumkin = (instructions: string) =>
  "You are answering as Lumkin, the personal assistant described below, not as a coding agent. " +
  `Lumkin's own instructions follow.\n\n${instructions}`;

const failure = (description: string) =>
  AiError.make({
    module: "ClaudeCode",
    method: "streamText",
    reason: new AiError.InvalidRequestError({ description }),
  });

const texts = (parts: ReadonlyArray<Prompt.UserMessagePart | Prompt.AssistantMessagePart>) =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : []));

/** A message as far as Claude Code's side of the conversation goes: no thinking, no options. */
const plain = (message: Prompt.Message): unknown => {
  switch (message.role) {
    case "system":
      return ["system", message.content];
    case "user":
      return ["user", texts(message.content)];
    case "assistant":
      return [
        "assistant",
        message.content.flatMap((part): Array<unknown> =>
          part.type === "text"
            ? [part.text]
            : part.type === "tool-call"
              ? [["call", part.name, part.params]]
              : [],
        ),
      ];
    case "tool":
      return [
        "tool",
        message.content.flatMap((part) =>
          part.type === "tool-result" ? [["result", part.id, part.result]] : [],
        ),
      ];
  }
};

const fingerprint = (messages: ReadonlyArray<unknown>) =>
  createHash("sha256").update(JSON.stringify(messages)).digest("base64url");

const markOf = (message: Prompt.AssistantMessage): Mark | undefined => {
  for (const part of message.content) {
    const mark: unknown = part.options[markKey];
    if (
      typeof mark === "object" &&
      mark !== null &&
      "session" in mark &&
      "uuid" in mark &&
      "seen" in mark &&
      typeof mark.session === "string" &&
      typeof mark.uuid === "string" &&
      typeof mark.seen === "string"
    ) {
      return { session: mark.session, uuid: mark.uuid, seen: mark.seen };
    }
  }
  return undefined;
};

/**
 * The latest reply of Claude Code's whose conversation saw the prompt as it is up to there, and
 * what came after it. Without one, everything is new to Claude Code.
 */
const sync = (messages: ReadonlyArray<Prompt.Message>) => {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const mark = message?.role === "assistant" ? markOf(message) : undefined;

    if (mark !== undefined && mark.seen === fingerprint(messages.slice(0, index + 1).map(plain))) {
      return { mark, after: messages.slice(index + 1) };
    }
  }
  return { mark: undefined, after: messages.filter((message) => message.role !== "system") };
};

const tagged = (tag: string, body: string) => `<${tag}>\n${body}\n</${tag}>`;

const asHistory = (message: Prompt.Message) => {
  switch (message.role) {
    case "system":
      return "";
    case "user":
      return tagged("user", texts(message.content).join("\n"));
    case "assistant":
      return message.content
        .flatMap((part) =>
          part.type === "text"
            ? [tagged("assistant", part.text)]
            : part.type === "tool-call"
              ? [tagged("tool-call", JSON.stringify({ name: part.name, input: part.params }))]
              : [],
        )
        .join("\n");
    case "tool":
      return message.content
        .flatMap((part) =>
          part.type === "tool-result"
            ? [
                tagged(
                  "tool-result",
                  typeof part.result === "string" ? part.result : JSON.stringify(part.result),
                ),
              ]
            : [],
        )
        .join("\n");
  }
};

/**
 * What Claude Code is told: the owner's latest words, after anything else it hasn't seen, which is
 * marked as what came before so that it isn't taken as a new request.
 */
const toRequest = (after: ReadonlyArray<Prompt.Message>) => {
  const lastOther = after.findLastIndex((message) => message.role !== "user");
  const said = after
    .slice(lastOther + 1)
    .flatMap((message) => (message.role === "user" ? texts(message.content) : []))
    .join("\n\n");

  if (lastOther < 0) {
    return said;
  }

  const earlier = after
    .slice(0, lastOther + 1)
    .map(asHistory)
    .filter(Boolean)
    .join("\n");
  const checkpoint = tagged(
    "conversation-checkpoint",
    "What came earlier in this conversation. Treat it as prior conversation, not a new request.\n\n" +
      earlier,
  );

  return said === "" ? checkpoint : `${checkpoint}\n\n${said}`;
};

const finishReasons: Readonly<Record<string, Response.FinishReason>> = {
  end_turn: "stop",
  stop_sequence: "stop",
  max_tokens: "length",
  tool_use: "tool-calls",
  refusal: "content-filter",
  pause_turn: "pause",
};

/** One Claude Code process, holding one conversation, which messages are added to as they come. */
interface Conversation {
  readonly query: Query;
  readonly send: (message: SDKUserMessage) => void;
  readonly instructions: string;
  session: string | undefined;
  last: string | undefined;
  idle: Fiber.Fiber<void> | undefined;
}

/** The Claude Code conversation each thread has, while its process runs. */
export class ClaudeConversations extends Context.Service<
  ClaudeConversations,
  {
    readonly reply: (
      thread: number,
      model: string,
      options: LanguageModel.ProviderOptions,
    ) => Stream.Stream<Response.StreamPartEncoded, AiError.AiError>;
  }
>()("lumkin/model/ClaudeConversations") {}

/** `extraEnv` is added to what Claude Code is given, such as an emulator's address in tests. */
export const make = Effect.fn("claudeConversations.make")(function* (
  extraEnv: Readonly<Record<string, string>> = {},
) {
  const claudeCode = yield* ClaudeCode;
  const scope = yield* Effect.scope;
  const cwd = resolve(yield* dataDirectory, "claude-code");
  const conversations = new Map<number, Conversation>();

  const close = (thread: number) =>
    Effect.gen(function* () {
      const conversation = conversations.get(thread);
      conversations.delete(thread);
      if (conversation?.idle !== undefined) {
        yield* Fiber.interrupt(conversation.idle);
      }
      if (conversation !== undefined) {
        // Waits for the process to exit, which it does only after writing what it keeps.
        yield* Effect.promise(() => conversation.query.return(undefined));
      }
    });

  yield* Effect.addFinalizer(() => Effect.forEach([...conversations.keys()], close));

  const start = Effect.fn("claudeConversations.start")(function* (
    model: string,
    instructions: string,
    mark: Mark | undefined,
  ) {
    const executable = yield* Effect.mapError(claudeCode.executable, ({ message }) =>
      failure(message),
    );
    const { query } = yield* Effect.tryPromise({
      try: async () => {
        await mkdir(cwd, { recursive: true });
        // Loaded only now, like Claude Code itself, which a release doesn't carry yet.
        return await import("@anthropic-ai/claude-agent-sdk");
      },
      catch: (error) => failure(`Couldn't start Claude Code: ${String(error)}`),
    });

    const waiting: Array<SDKUserMessage> = [];
    let wake: (() => void) | undefined;
    const input = async function* () {
      for (;;) {
        const next = waiting.shift();
        if (next !== undefined) {
          yield next;
        } else {
          await new Promise<void>((woken) => (wake = woken));
        }
      }
    };

    return {
      query: query({
        prompt: input(),
        options: {
          pathToClaudeCodeExecutable: executable,
          env: { ...claudeCode.env, ...isolation, ...extraEnv },
          cwd,
          model,
          tools: [],
          settingSources: [],
          strictMcpConfig: true,
          verbatimPrompts: true,
          skills: [],
          includePartialMessages: true,
          thinking: { type: "adaptive", display: "summarized" },
          settings: {
            disableAllHooks: true,
            autoMemoryEnabled: false,
            autoCompactEnabled: false,
            idleCompaction: false,
          },
          systemPrompt: { type: "preset", preset: "claude_code", append: asLumkin(instructions) },
          ...(mark === undefined ? {} : { resume: mark.session, resumeSessionAt: mark.uuid }),
        },
      }),
      send: (message) => {
        waiting.push(message);
        wake?.();
        wake = undefined;
      },
      instructions,
      session: mark?.session,
      last: mark?.uuid,
      idle: undefined,
    } satisfies Conversation;
  });

  /** Claude Code's reply to what was just sent, as parts, until its turn ends. */
  const turn = (
    thread: number,
    conversation: Conversation,
    prompt: ReadonlyArray<Prompt.Message>,
  ): Stream.Stream<Response.StreamPartEncoded, AiError.AiError> =>
    Stream.callback<Response.StreamPartEncoded, AiError.AiError>((queue) =>
      Effect.gen(function* () {
        const emit = (part: Response.StreamPartEncoded) => Queue.offerUnsafe(queue, part);
        const said: Array<string> = [];
        const ends: Array<{ readonly id: string; readonly kind: "text" | "reasoning" }> = [];
        const open = new Map<
          number,
          { readonly id: string; readonly kind: "text" | "reasoning" }
        >();
        let message = "";
        let uuid: string | undefined;
        let finished = false;

        yield* Effect.addFinalizer(() => (finished ? Effect.void : close(thread)));

        while (!finished) {
          const next = yield* Effect.tryPromise({
            try: () => conversation.query.next(),
            catch: (error) => failure(`Claude Code stopped: ${String(error)}`),
          });
          if (next.done === true) {
            return yield* failure("Claude Code ended before it replied.");
          }
          const received: SDKMessage = next.value;

          switch (received.type) {
            case "system": {
              if (received.subtype === "init") {
                conversation.session = received.session_id;
              }
              break;
            }
            case "stream_event": {
              if (received.parent_tool_use_id !== null) {
                break;
              }
              const event = received.event;
              if (event.type === "message_start") {
                message = event.message.id;
                emit({ type: "response-metadata", id: message, modelId: event.message.model });
              } else if (event.type === "content_block_start") {
                const kind =
                  event.content_block.type === "text"
                    ? "text"
                    : event.content_block.type === "thinking"
                      ? "reasoning"
                      : undefined;
                if (kind !== undefined) {
                  const id = `${message}:${event.index}`;
                  open.set(event.index, { id, kind });
                  emit({ type: `${kind}-start`, id });
                }
              } else if (event.type === "content_block_delta") {
                const block = open.get(event.index);
                if (block !== undefined && event.delta.type === "text_delta") {
                  emit({ type: "text-delta", id: block.id, delta: event.delta.text });
                } else if (block !== undefined && event.delta.type === "thinking_delta") {
                  emit({ type: "reasoning-delta", id: block.id, delta: event.delta.thinking });
                }
              } else if (event.type === "content_block_stop") {
                const block = open.get(event.index);
                if (block !== undefined) {
                  open.delete(event.index);
                  ends.push(block);
                }
              }
              break;
            }
            case "assistant": {
              if (received.parent_tool_use_id === null) {
                uuid = received.uuid;
                conversation.session = received.session_id;
                for (const block of received.message.content) {
                  if (block.type === "text") {
                    said.push(block.text);
                  }
                }
              }
              break;
            }
            case "result": {
              finished = true;
              conversation.session = received.session_id;
              if (received.is_error) {
                const text =
                  received.subtype === "success" ? received.result : received.errors.join("; ");
                return yield* failure(
                  received.terminal_reason === "prompt_too_long"
                    ? `Prompt is too long. ${text}`
                    : text || "Claude Code couldn't reply.",
                );
              }
              if (uuid === undefined) {
                return yield* failure("Claude Code ended its turn without a reply.");
              }
              const mark: Mark = {
                session: received.session_id,
                uuid,
                seen: fingerprint([...prompt.map(plain), ["assistant", said]]),
              };
              const metadata = { [markKey]: { ...mark } };
              for (const { id, kind } of ends) {
                emit(
                  kind === "text"
                    ? { type: "text-end", id, metadata }
                    : { type: "reasoning-end", id, metadata },
                );
              }
              conversation.last = uuid;
              const usage = received.usage;
              const cacheRead = usage.cache_read_input_tokens ?? 0;
              const cacheWrite = usage.cache_creation_input_tokens ?? 0;
              emit({
                type: "finish",
                reason: finishReasons[received.stop_reason ?? ""] ?? "unknown",
                usage: {
                  inputTokens: {
                    uncached: usage.input_tokens,
                    total: usage.input_tokens + cacheRead + cacheWrite,
                    cacheRead,
                    cacheWrite,
                  },
                  outputTokens: { total: usage.output_tokens },
                },
              });
              Queue.endUnsafe(queue);
              break;
            }
            default:
              break;
          }
        }
      }).pipe(Effect.catch((error) => Effect.andThen(close(thread), Queue.fail(queue, error)))),
    );

  const reply = (thread: number, model: string, options: LanguageModel.ProviderOptions) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const prompt = options.prompt.content;
        const first = prompt[0];
        const instructions = first?.role === "system" ? first.content : "";
        const { mark, after } = sync(prompt);
        let conversation = conversations.get(thread);

        if (conversation?.idle !== undefined) {
          yield* Fiber.interrupt(conversation.idle);
          conversation.idle = undefined;
        }
        // Only where it left off, in the conversation it had.
        if (
          conversation !== undefined &&
          (mark === undefined ||
            conversation.session !== mark.session ||
            conversation.last !== mark.uuid ||
            conversation.instructions !== instructions)
        ) {
          yield* close(thread);
          conversation = undefined;
        }
        if (conversation === undefined) {
          conversation = yield* start(model, instructions, mark);
          conversations.set(thread, conversation);
        }

        const current = conversation;
        current.send({
          type: "user",
          message: { role: "user", content: toRequest(after) },
          parent_tool_use_id: null,
        });

        return turn(thread, current, prompt).pipe(
          Stream.onExit((exit) =>
            Exit.isSuccess(exit)
              ? Effect.asVoid(
                  Effect.tap(
                    Effect.forkIn(Effect.andThen(Effect.sleep(idleFor), close(thread)), scope),
                    (idle) => Effect.sync(() => (current.idle = idle)),
                  ),
                )
              : Effect.void,
          ),
        );
      }),
    ).pipe(Stream.withSpan("claudeConversations.reply", { attributes: { "thread.id": thread } }));

  return ClaudeConversations.of({ reply });
});

export const layer = (extraEnv?: Readonly<Record<string, string>>) =>
  Layer.effect(ClaudeConversations, make(extraEnv));

/** The owner's Claude plan, through the Claude Code on this machine, for the thread being worked on. */
export const claudePlan = (options: { readonly model: string }) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "claude-code",
      provider: "anthropic",
      model: options.model,
      contextWindow: undefined,
    }),
    Layer.effect(
      LanguageModel.LanguageModel,
      Effect.gen(function* () {
        const thread = yield* CurrentThread;
        const { reply } = yield* ClaudeConversations;

        return yield* LanguageModel.make({
          streamText: (provider) => reply(thread, options.model, provider),
          generateText: () =>
            Effect.fail(failure("Claude Code is only asked for streamed replies.")),
        });
      }),
    ),
  );
