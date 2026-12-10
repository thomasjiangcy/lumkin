import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import type { ModelInfo, Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Context, DateTime, Duration, Effect, Fiber, Layer, Queue, Stream } from "effect";
import { AiError, LanguageModel, Prompt, type Response, Tool } from "effect/ai";

import { ClaudeCode } from "#claude-code/program.ts";
import { dataDirectory } from "#database/database.ts";
import { type Effort, Model } from "#model/model.ts";

/** The thread a step works on, for a model that keeps a conversation for each. */
export class CurrentThread extends Context.Service<CurrentThread, number>()(
  "lumkin/CurrentThread",
) {}

/**
 * Where a reply came from in Claude Code, what its conversation had seen by then, and the thread it
 * was in. Marks from before threads have no thread.
 */
interface Mark {
  readonly session: string;
  readonly uuid: string;
  readonly seen: string;
  readonly thread: number | undefined;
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

const stopWithin = Duration.seconds(10);

// What Claude Code reports of each failed request. It has tried again by then, so Lumkin doesn't.
const signedOut = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
]);

/** Why Claude Code couldn't reply, as Lumkin tells a provider's failures apart. */
const failed = (
  text: string,
  terminal: string | undefined,
  category: string | undefined,
  resetsAt: number | undefined,
) => {
  if (terminal === "prompt_too_long") {
    return failure(`Prompt is too long. ${text}`);
  }
  if (category === "rate_limit" || category === "billing_error") {
    return AiError.make({
      module: "ClaudeCode",
      method: "streamText",
      reason: new AiError.QuotaExhaustedError({
        ...(resetsAt === undefined ? {} : { resetAt: DateTime.makeUnsafe(resetsAt * 1000) }),
        metadata: { claudeCode: { text } },
      }),
    });
  }
  if (category !== undefined && signedOut.has(category)) {
    return AiError.make({
      module: "ClaudeCode",
      method: "streamText",
      reason: new AiError.AuthenticationError({
        kind: "Unknown",
        description: `Claude Code here isn't signed in to the Claude plan any more. ${text}`,
      }),
    });
  }
  return failure(text || "Claude Code couldn't reply.");
};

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
      const thread = "thread" in mark && typeof mark.thread === "number" ? mark.thread : undefined;
      return { session: mark.session, uuid: mark.uuid, seen: mark.seen, thread };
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
  return { mark: undefined, after: messages[0]?.role === "system" ? messages.slice(1) : messages };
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

type Block = Exclude<SDKUserMessage["message"]["content"], string>[number];

type ResultBlock = Exclude<
  Extract<Block, { readonly type: "tool_result" }>["content"],
  string | undefined
>[number];

const base64 = (data: Prompt.FilePart["data"]) =>
  data instanceof Uint8Array ? Buffer.from(data).toString("base64") : String(data);

const isImage = (
  mediaType: string,
): mediaType is "image/png" | "image/jpeg" | "image/gif" | "image/webp" =>
  mediaType === "image/png" ||
  mediaType === "image/jpeg" ||
  mediaType === "image/gif" ||
  mediaType === "image/webp";

/** A picture or a PDF, as Claude Code takes it. Anything else was already put into words. */
const fileBlock = ({
  mediaType,
  data,
}: Prompt.FilePart): Array<Extract<ResultBlock, { readonly type: "image" | "document" }>> =>
  mediaType === "application/pdf"
    ? [{ type: "document", source: { type: "base64", media_type: mediaType, data: base64(data) } }]
    : isImage(mediaType)
      ? [{ type: "image", source: { type: "base64", media_type: mediaType, data: base64(data) } }]
      : [];

/** The owner's latest words, and the files with them, in order. */
const saidWith = (latest: ReadonlyArray<Prompt.Message>) => {
  const blocks: Array<Block> = [];
  let words: Array<string> = [];
  const flush = () => {
    if (words.length > 0) {
      blocks.push({ type: "text", text: words.join("\n\n") });
      words = [];
    }
  };

  for (const message of latest) {
    for (const part of message.role === "user" ? message.content : []) {
      if (part.type === "text") {
        words.push(part.text);
      } else {
        flush();
        blocks.push(...fileBlock(part));
      }
    }
  }
  flush();

  return blocks;
};

/**
 * What Claude Code is told: the owner's latest words and files, after anything else it hasn't seen,
 * which is marked as what came before so that it isn't taken as a new request.
 */
const toRequest = (messages: ReadonlyArray<Prompt.Message>): Array<Block> => {
  const notes = messages.flatMap((message) =>
    message.role === "system"
      ? [{ type: "text" as const, text: tagged("system-reminder", message.content) }]
      : [],
  );
  return [...withoutNotes(messages.filter((message) => message.role !== "system")), ...notes];
};

const withoutNotes = (after: ReadonlyArray<Prompt.Message>): Array<Block> => {
  const lastOther = after.findLastIndex((message) => message.role !== "user");
  const said = saidWith(after.slice(lastOther + 1));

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

  const [first, ...rest] = said;

  return first?.type === "text"
    ? [{ type: "text", text: `${checkpoint}\n\n${first.text}` }, ...rest]
    : [{ type: "text", text: checkpoint }, ...said];
};

const finishReasons: Readonly<Record<string, Response.FinishReason>> = {
  end_turn: "stop",
  stop_sequence: "stop",
  max_tokens: "length",
  tool_use: "tool-calls",
  refusal: "content-filter",
  pause_turn: "pause",
};

/**
 * Claude Code's calls to Lumkin's tools, matched in order to the tool calls Lumkin was given: the
 * nth call it makes is the nth tool call. Each waits until Lumkin has run the tool.
 */
interface Held {
  readonly ids: Array<string>;
  readonly answers: Map<string, CallToolResult>;
  readonly waiting: Map<number, (answer: CallToolResult) => void>;
  served: number;
}

/** One Claude Code process, holding one conversation, which messages are added to as they come. */
interface Conversation {
  readonly query: Query;
  readonly send: (message: SDKUserMessage) => void;
  readonly model: string;
  readonly effort: Effort | undefined;
  readonly instructions: string;
  readonly tools: string;
  readonly held: Held;
  readonly thread: number;
  session: string | undefined;
  last: string | undefined;
  idle: Fiber.Fiber<void> | undefined;
}

/**
 * Whether a conversation starts on a copy of the one it resumes: none, one that goes once the call
 * aside is done, as for a summary, or one that's kept, as when a thread goes on from main's reply.
 */
type Copy = "none" | "aside" | "kept";

const toolPrefix = "mcp__lumkin__";

// Arguments are kept as the model sent them, and checked only when the call runs.
const parameters = (json: string): unknown => {
  try {
    return json === "" ? {} : JSON.parse(json);
  } catch {
    return null;
  }
};

const resultText = (part: Prompt.ToolResultPart) =>
  typeof part.result === "string" ? part.result : JSON.stringify(part.result);

/** A call's answer through Lumkin's tool server, which takes words and pictures, but no PDFs. */
const answerOf = (part: Prompt.ToolResultPart): CallToolResult => ({
  content:
    part.modelOutput === undefined
      ? [{ type: "text", text: resultText(part) }]
      : part.modelOutput.map((output) =>
          output.type === "text"
            ? { type: "text", text: output.text }
            : isImage(output.mediaType)
              ? { type: "image", data: base64(output.data), mimeType: output.mediaType }
              : { type: "text", text: Prompt.toolModelOutputToText([output]) },
        ),
  isError: part.isFailure,
});

/** A call's answer in a message of the owner's, which takes words, pictures and PDFs. */
const resultContent = (part: Prompt.ToolResultPart): string | Array<ResultBlock> =>
  part.modelOutput === undefined
    ? resultText(part)
    : part.modelOutput.flatMap((output): Array<ResultBlock> => {
        if (output.type === "text") {
          return [{ type: "text", text: output.text }];
        }

        const blocks = fileBlock(output);

        return blocks.length > 0
          ? blocks
          : [{ type: "text", text: Prompt.toolModelOutputToText([output]) }];
      });

/** Gives the answers to the calls waiting for them, and keeps the rest for calls still to come. */
const answer = (held: Held, results: ReadonlyArray<Prompt.ToolResultPart>) => {
  for (const result of results) {
    held.answers.set(result.id, answerOf(result));
  }
  for (const [index, give] of held.waiting) {
    const found = held.answers.get(held.ids[index] ?? "");
    if (found !== undefined) {
      held.waiting.delete(index);
      give(found);
    }
  }
};

const unanswered = (held: Held) => held.ids.filter((id) => !held.answers.has(id));

const resultsIn = (message: Prompt.Message | undefined) =>
  message?.role === "tool"
    ? message.content.flatMap((part) => (part.type === "tool-result" ? [part] : []))
    : [];

/** The owner's latest words, and anything else new, as a message's content. */
const userContent = (
  results: ReadonlyArray<Prompt.ToolResultPart>,
  rest: ReadonlyArray<Prompt.Message>,
): SDKUserMessage["message"]["content"] => {
  const request = toRequest(rest);
  const only = request[0];

  // Words alone go as they are.
  return results.length === 0 && request.length <= 1 && (only === undefined || only.type === "text")
    ? (only?.text ?? "")
    : [
        ...results.map((result) => ({
          type: "tool_result" as const,
          tool_use_id: result.id,
          content: resultContent(result),
          is_error: result.isFailure,
        })),
        ...request,
      ];
};

/** The Claude Code conversation each thread has, while its process runs. */
export class ClaudeConversations extends Context.Service<
  ClaudeConversations,
  {
    readonly reply: (
      thread: number,
      model: string,
      effort: Effort | undefined,
      options: LanguageModel.ProviderOptions,
    ) => Stream.Stream<Response.StreamPartEncoded, AiError.AiError>;
    /** How many tokens a prompt to `model` can have, once Claude Code has said. */
    readonly contextWindow: (model: string) => number | undefined;
    /** The models the owner's plan offers, and the efforts each takes, as Claude Code lists them. */
    readonly models: Effect.Effect<ReadonlyArray<ModelInfo>, AiError.AiError>;
  }
>()("lumkin/model/ClaudeConversations") {
  static readonly layer = (extraEnv?: Readonly<Record<string, string>>) =>
    Layer.effect(ClaudeConversations, make(extraEnv));
}

/** `extraEnv` is added to what Claude Code is given, such as an emulator's address in tests. */
export const make = Effect.fn("claudeConversations.make")(function* (
  extraEnv: Readonly<Record<string, string>> = {},
) {
  const claudeCode = yield* ClaudeCode;
  const scope = yield* Effect.scope;
  const cwd = resolve(yield* dataDirectory, "claude-code");
  const conversations = new Map<number, Conversation>();
  const windows = new Map<string, number>();

  const shut = (conversation: Conversation) =>
    Effect.gen(function* () {
      // Interrupted first, or a turn left waiting on Lumkin's tools would go on once they're
      // cancelled, and ask the model again for nothing.
      yield* Effect.tryPromise(() => conversation.query.interrupt()).pipe(
        Effect.timeout(stopWithin),
        Effect.ignore,
      );
      // Waits for the process to exit, which it does only after writing what it keeps.
      yield* Effect.promise(() => conversation.query.return(undefined));
    });

  const close = (thread: number) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const conversation = conversations.get(thread);
        if (conversation !== undefined) {
          yield* shut(conversation);
          if (conversations.get(thread) === conversation) {
            conversations.delete(thread);
          }
        }
      }),
    );

  yield* Effect.addFinalizer(() => Effect.forEach([...conversations.keys()], close));

  const start = Effect.fn("claudeConversations.start")(function* (
    model: string,
    effort: Effort | undefined,
    instructions: string,
    tools: ReadonlyArray<Tool.Any>,
    mark: Mark | undefined,
    thread: number,
    copy: Copy = "none",
  ) {
    const executable = yield* Effect.mapError(claudeCode.executable, ({ message }) =>
      failure(message),
    );
    const [{ query }, { McpServer }, { CallToolRequestSchema, ListToolsRequestSchema }] =
      yield* Effect.tryPromise({
        try: async () => {
          await mkdir(cwd, { recursive: true });
          // Loaded only now, like Claude Code itself, which a release doesn't carry yet.
          return await Promise.all([
            import("@anthropic-ai/claude-agent-sdk"),
            import("@modelcontextprotocol/sdk/server/mcp.js"),
            import("@modelcontextprotocol/sdk/types.js"),
          ]);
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

    const offered = tools.map((tool) => ({
      name: tool.name,
      description: Tool.getDescription(tool) ?? "",
      inputSchema: Tool.getJsonSchema(tool),
    }));
    const held: Held = { ids: [], answers: new Map(), waiting: new Map(), served: 0 };
    // Lumkin's tools, which Lumkin runs. Claude Code is told only once Lumkin has.
    const server = new McpServer(
      { name: "lumkin", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    server.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: offered.map((tool) => ({
        ...tool,
        // One at a time, so that its calls come in the order of the tool calls.
        annotations: { readOnlyHint: false },
        _meta: { "anthropic/alwaysLoad": true },
      })),
    }));
    server.server.setRequestHandler(
      CallToolRequestSchema,
      () =>
        new Promise<CallToolResult>((give) => {
          const index = held.served++;
          const found = held.answers.get(held.ids[index] ?? "");
          if (found !== undefined) {
            give(found);
          } else {
            held.waiting.set(index, give);
          }
        }),
    );

    return {
      query: query({
        prompt: input(),
        options: {
          pathToClaudeCodeExecutable: executable,
          env: { ...claudeCode.env, ...isolation, ...extraEnv },
          cwd,
          model,
          tools: [],
          mcpServers: { lumkin: { type: "sdk", name: "lumkin", instance: server } },
          allowedTools: offered.map(({ name }) => `${toolPrefix}${name}`),
          permissionMode: "dontAsk",
          settingSources: [],
          strictMcpConfig: true,
          verbatimPrompts: true,
          skills: [],
          includePartialMessages: true,
          thinking: { type: "adaptive", display: "summarized" },
          ...(effort === undefined ? {} : { effort }),
          settings: {
            disableAllHooks: true,
            autoMemoryEnabled: false,
            autoCompactEnabled: false,
            idleCompaction: false,
          },
          systemPrompt: {
            type: "preset",
            preset: "claude_code",
            append: asLumkin(instructions),
            snapshot: false,
          },
          ...(mark === undefined ? {} : { resume: mark.session, resumeSessionAt: mark.uuid }),
          ...(copy === "aside" ? { forkSession: true, persistSession: false } : {}),
          ...(copy === "kept" ? { forkSession: true } : {}),
        },
      }),
      send: (message) => {
        waiting.push(message);
        wake?.();
        wake = undefined;
      },
      model,
      effort,
      instructions,
      tools: JSON.stringify(offered),
      held,
      thread,
      session: mark?.session,
      last: mark?.uuid,
      idle: undefined,
    } satisfies Conversation;
  });

  /**
   * Claude Code's reply to what was just sent, as parts: until its turn ends, or until it calls
   * Lumkin's tools, which Lumkin then runs before the next step carries the turn on.
   */
  const turn = (
    // What's done with the conversation if the turn doesn't end as it should.
    discard: Effect.Effect<void>,
    conversation: Conversation,
    prompt: ReadonlyArray<Prompt.Message>,
  ): Stream.Stream<Response.StreamPartEncoded, AiError.AiError> =>
    Stream.callback<Response.StreamPartEncoded, AiError.AiError>((queue) =>
      Effect.gen(function* () {
        const emit = (part: Response.StreamPartEncoded) => Queue.offerUnsafe(queue, part);
        const said: Array<unknown> = [];
        const ends: Array<{ readonly id: string; readonly kind: "text" | "reasoning" }> = [];
        const open = new Map<
          number,
          { readonly id: string; readonly kind: "text" | "reasoning" }
        >();
        const calling = new Map<number, { id: string; name: string; json: string }>();
        const calls: Array<{
          readonly id: string;
          readonly name: string;
          readonly params: unknown;
        }> = [];
        let message = "";
        let uuid: string | undefined;
        let stopReason: string | null = null;
        let category: string | undefined;
        let resetsAt: number | undefined;
        let usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
        let finished = false;

        // Stopped before the reply ended: Claude Code's turn is interrupted, and its process kept for
        // the next. Unless a call of Lumkin's tools came in meanwhile, which no tool call matches.
        yield* Effect.addFinalizer(() =>
          finished
            ? Effect.void
            : Effect.tryPromise(async () => {
                await conversation.query.interrupt();
                for (let next = await conversation.query.next(); next.done !== true;) {
                  if (next.value.type === "result") {
                    return;
                  }
                  next = await conversation.query.next();
                }
                throw new Error("Claude Code ended");
              }).pipe(
                Effect.timeout(stopWithin),
                Effect.filterOrFail(
                  () => conversation.held.served === conversation.held.ids.length,
                ),
                Effect.catch(() => discard),
              ),
        );

        const end = (reason: Response.FinishReason, session: string) => {
          finished = true;
          if (uuid === undefined) {
            return failure("Claude Code ended its turn without a reply.");
          }
          const mark = {
            session,
            uuid,
            thread: conversation.thread,
            seen: fingerprint([
              ...prompt.map(plain),
              ["assistant", [...said, ...calls.map(({ name, params }) => ["call", name, params])]],
            ]),
          } satisfies Mark;
          const metadata = { [markKey]: { ...mark } };
          for (const { id, kind } of ends) {
            emit(
              kind === "text"
                ? { type: "text-end", id, metadata }
                : { type: "reasoning-end", id, metadata },
            );
          }
          for (const call of calls) {
            emit({ type: "tool-call", ...call, providerExecuted: false, metadata });
          }
          conversation.held.ids.push(...calls.map(({ id }) => id));
          conversation.last = uuid;
          emit({
            type: "finish",
            reason,
            usage: {
              inputTokens: {
                uncached: usage.input,
                total: usage.input + usage.cacheRead + usage.cacheWrite,
                cacheRead: usage.cacheRead,
                cacheWrite: usage.cacheWrite,
              },
              outputTokens: { total: usage.output },
            },
          });
          Queue.endUnsafe(queue);
          return undefined;
        };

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
                const started = event.message.usage;
                usage = {
                  input: started.input_tokens,
                  cacheRead: started.cache_read_input_tokens ?? 0,
                  cacheWrite: started.cache_creation_input_tokens ?? 0,
                  output: started.output_tokens,
                };
                emit({ type: "response-metadata", id: message, modelId: event.message.model });
              } else if (event.type === "content_block_start") {
                const block = event.content_block;
                if (block.type === "tool_use" && block.name.startsWith(toolPrefix)) {
                  calling.set(event.index, {
                    id: block.id,
                    name: block.name.slice(toolPrefix.length),
                    json: "",
                  });
                }
                const kind =
                  block.type === "text"
                    ? "text"
                    : block.type === "thinking"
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
                } else if (event.delta.type === "input_json_delta") {
                  const call = calling.get(event.index);
                  if (call !== undefined) {
                    call.json += event.delta.partial_json;
                  }
                }
              } else if (event.type === "content_block_stop") {
                const block = open.get(event.index);
                if (block !== undefined) {
                  open.delete(event.index);
                  ends.push(block);
                }
                const call = calling.get(event.index);
                if (call !== undefined) {
                  calling.delete(event.index);
                  calls.push({
                    id: call.id,
                    name: call.name,
                    params: parameters(call.json),
                  });
                }
              } else if (event.type === "message_delta") {
                stopReason = event.delta.stop_reason;
                usage = { ...usage, output: event.usage.output_tokens };
              } else if (
                event.type === "message_stop" &&
                stopReason === "tool_use" &&
                calls.length > 0
              ) {
                // Its calls wait for Lumkin to run the tools, and the next step carries the turn on.
                const ended = end("tool-calls", conversation.session ?? "");
                if (ended !== undefined) {
                  return yield* ended;
                }
              }
              break;
            }
            case "rate_limit_event": {
              if (received.rate_limit_info.status === "rejected") {
                resetsAt = received.rate_limit_info.resetsAt;
              }
              break;
            }
            case "assistant": {
              category = received.error ?? category;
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
              conversation.session = received.session_id;
              if (received.is_error) {
                finished = true;
                const text =
                  received.subtype === "success" ? received.result : received.errors.join("; ");
                yield* Effect.logWarning(`Claude Code couldn't reply: ${text}`);
                return yield* failed(text, received.terminal_reason, category, resetsAt);
              }
              for (const [name, { contextWindow }] of Object.entries(received.modelUsage)) {
                windows.set(name, contextWindow);
              }
              const ended = end(
                finishReasons[stopReason ?? received.stop_reason ?? ""] ?? "unknown",
                received.session_id,
              );
              if (ended !== undefined) {
                return yield* ended;
              }
              break;
            }
            default:
              break;
          }
        }
      }).pipe(Effect.catch((error) => Effect.andThen(discard, Queue.fail(queue, error)))),
    );

  const reply = (
    thread: number,
    model: string,
    effort: Effort | undefined,
    options: LanguageModel.ProviderOptions,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const prompt = options.prompt.content;
        const first = prompt[0];
        const instructions = first?.role === "system" ? first.content : "";
        const tools = JSON.stringify(
          options.tools.map((tool) => ({
            name: tool.name,
            description: Tool.getDescription(tool) ?? "",
            inputSchema: Tool.getJsonSchema(tool),
          })),
        );
        const { mark, after } = sync(prompt);
        const results = resultsIn(after[0]);
        const rest = results.length > 0 ? after.slice(1) : after;

        // A summary offers the thread's tools but asks for none, and may come while the thread goes
        // on. It's asked aside, on a copy of the conversation, which goes when the summary is done.
        // Without tools, every call asks for none.
        if (options.toolChoice === "none" && options.tools.length > 0) {
          const aside = yield* start(
            model,
            effort,
            instructions,
            options.tools,
            mark,
            thread,
            "aside",
          );
          aside.send({
            type: "user",
            message: { role: "user", content: userContent(results, rest) },
            parent_tool_use_id: null,
          });
          return turn(shut(aside), aside, prompt).pipe(Stream.ensuring(shut(aside)));
        }

        const idle = conversations.get(thread)?.idle;
        if (idle !== undefined) {
          yield* Fiber.interrupt(idle);
        }
        let conversation = conversations.get(thread);
        if (conversation !== undefined) {
          conversation.idle = undefined;
        }
        // Only where it left off, in the conversation it had, with the same model and tools.
        if (
          conversation !== undefined &&
          (mark === undefined ||
            conversation.model !== model ||
            conversation.effort !== effort ||
            conversation.session !== mark.session ||
            conversation.last !== mark.uuid ||
            conversation.instructions !== instructions ||
            conversation.tools !== tools ||
            !unanswered(conversation.held).every((id) =>
              results.some((result) => result.id === id),
            ) ||
            // Stopped, or written to, while its tools ran: its turn, still going, is left behind.
            (results.length > 0 && rest.length > 0))
        ) {
          yield* close(thread);
          conversation = undefined;
        }

        // Another thread's reply, or one from before threads, is gone on from on a copy of its own,
        // so that no two threads write to one conversation.
        const copy =
          mark !== undefined && (mark.thread !== thread || results.length > 0) ? "kept" : "none";
        const current =
          conversation ??
          (yield* start(model, effort, instructions, options.tools, mark, thread, copy));
        conversations.set(thread, current);

        // Its calls are waiting for these answers, unless it was started again since.
        if (conversation !== undefined && results.length > 0) {
          answer(current.held, results);
        } else {
          current.send({
            type: "user",
            message: { role: "user", content: userContent(results, rest) },
            parent_tool_use_id: null,
          });
        }

        return turn(close(thread), current, prompt).pipe(
          Stream.onExit(() =>
            conversations.get(thread) === current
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

  const models = Effect.gen(function* () {
    const executable = yield* Effect.mapError(claudeCode.executable, ({ message }) =>
      failure(message),
    );

    return yield* Effect.tryPromise({
      try: async () => {
        await mkdir(cwd, { recursive: true });
        const { query } = await import("@anthropic-ai/claude-agent-sdk");
        const listing = query({
          prompt: (async function* () {})(),
          options: {
            pathToClaudeCodeExecutable: executable,
            env: { ...claudeCode.env, ...isolation, ...extraEnv },
            cwd,
            tools: [],
            settingSources: [],
            persistSession: false,
          },
        });
        try {
          return await listing.supportedModels();
        } finally {
          await listing.return(undefined);
        }
      },
      catch: (error) => failure(`Couldn't list Claude's models: ${String(error)}`),
    });
  }).pipe(Effect.withSpan("claudeConversations.models"));

  return ClaudeConversations.of({
    reply,
    contextWindow: (model) => windows.get(model),
    models,
  });
});

/** The owner's Claude plan, through the Claude Code on this machine, for the thread being worked on. */
export const claudePlan = (options: {
  readonly model: string;
  readonly effort?: Effort | undefined;
}) =>
  Layer.merge(
    Layer.effect(
      Model,
      Effect.map(ClaudeConversations, ({ contextWindow }) => ({
        api: "claude-code",
        provider: "anthropic",
        model: options.model,
        // Unknown until Claude Code's first reply says, so nothing is compacted ahead of time before.
        contextWindow: contextWindow(options.model),
      })),
    ),
    Layer.effect(
      LanguageModel.LanguageModel,
      Effect.gen(function* () {
        const thread = yield* CurrentThread;
        const { reply } = yield* ClaudeConversations;

        return yield* LanguageModel.make({
          streamText: (provider) => reply(thread, options.model, options.effort, provider),
          generateText: () =>
            Effect.fail(failure("Claude Code is only asked for streamed replies.")),
        });
      }),
    ),
  );
