import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";

import type { ModelInfo, Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Queue,
  Stream,
  type Tracer,
} from "effect";
import { AiError, LanguageModel, Prompt, type Response, Telemetry, Tool } from "effect/ai";
import { toCodecAnthropic } from "effect/ai/AnthropicStructuredOutput";

import { ClaudeCode } from "#claude-code/program.ts";
import { CurrentThread, type Effort, Model } from "#model/model.ts";

interface Mark {
  readonly session: string;
  readonly uuid: string;
  readonly seen: string;
  readonly thread: string | undefined;
}

const markKey = "claudeCode";
const idleFor = Duration.minutes(5);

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

const signedOut = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
]);

const failed = (
  text: string,
  terminal: string | undefined,
  category: string | undefined,
  resetsAt: number | undefined,
  stopReason: string | null,
) => {
  if (stopReason === "refusal") {
    return AiError.make({
      module: "ClaudeCode",
      method: "streamText",
      reason: new AiError.ContentPolicyError({ description: text }),
    });
  }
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
      const thread = "thread" in mark && typeof mark.thread === "string" ? mark.thread : undefined;
      return { session: mark.session, uuid: mark.uuid, seen: mark.seen, thread };
    }
  }
  return undefined;
};

const fromTheStart = (messages: ReadonlyArray<Prompt.Message>) => ({
  mark: undefined,
  after: messages[0]?.role === "system" ? messages.slice(1) : messages,
});

const lostItsSession = ({ reason }: AiError.AiError) =>
  reason._tag === "InvalidRequestError" &&
  /^No (conversation|message) found with /.test(reason.description ?? "");

const sync = (messages: ReadonlyArray<Prompt.Message>) => {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const mark = message?.role === "assistant" ? markOf(message) : undefined;

    if (mark !== undefined && mark.seen === fingerprint(messages.slice(0, index + 1).map(plain))) {
      return { mark, after: messages.slice(index + 1) };
    }
  }
  return fromTheStart(messages);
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

const fileBlock = ({
  mediaType,
  data,
}: Prompt.FilePart): Array<Extract<ResultBlock, { readonly type: "image" | "document" }>> =>
  mediaType === "application/pdf"
    ? [{ type: "document", source: { type: "base64", media_type: mediaType, data: base64(data) } }]
    : isImage(mediaType)
      ? [{ type: "image", source: { type: "base64", media_type: mediaType, data: base64(data) } }]
      : [];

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

const toRequest = (messages: ReadonlyArray<Prompt.Message>): Array<Block> => {
  const notes = messages.flatMap((message) =>
    message.role === "system"
      ? [{ type: "text" as const, text: tagged("system-reminder", message.content) }]
      : [],
  );
  return [...withoutNotes(messages.filter((message) => message.role !== "system")), ...notes];
};

const filesOf = (message: Prompt.Message): Array<Block> => {
  switch (message.role) {
    case "user":
      return message.content.flatMap((part) => (part.type === "file" ? fileBlock(part) : []));
    case "tool":
      return message.content.flatMap((part) =>
        part.type === "tool-result"
          ? (part.modelOutput ?? []).flatMap((output) =>
              output.type === "file" ? fileBlock(output) : [],
            )
          : [],
      );
    default:
      return [];
  }
};

const checkpointOf = (earlier: ReadonlyArray<Prompt.Message>) => {
  const blocks: Array<Block> = [];
  let words =
    "<conversation-checkpoint>\nWhat came earlier in this conversation. Treat it as prior conversation, not a new request.\n";

  for (const message of earlier) {
    const text = asHistory(message);
    const files = filesOf(message);

    if (text !== "") {
      words += `\n${text}`;
    }
    if (files.length > 0) {
      blocks.push({ type: "text", text: words }, ...files);
      words = "";
    }
  }
  return { blocks, end: `${words}\n</conversation-checkpoint>`.trimStart() };
};

const withoutNotes = (after: ReadonlyArray<Prompt.Message>): Array<Block> => {
  const lastOther = after.findLastIndex((message) => message.role !== "user");
  const said = saidWith(after.slice(lastOther + 1));

  if (lastOther < 0) {
    return said;
  }
  const { blocks, end } = checkpointOf(after.slice(0, lastOther + 1));
  const [first, ...rest] = said;

  return first?.type === "text"
    ? [...blocks, { type: "text", text: `${end}\n\n${first.text}` }, ...rest]
    : [...blocks, { type: "text", text: end }, ...said];
};

const finishReasons: Readonly<Record<string, Response.FinishReason>> = {
  end_turn: "stop",
  stop_sequence: "stop",
  max_tokens: "length",
  tool_use: "tool-calls",
  refusal: "content-filter",
  pause_turn: "pause",
};

const annotateReply = (span: Tracer.Span, part: Response.StreamPartEncoded) => {
  if (part.type === "response-metadata") {
    Telemetry.addGenAIAnnotations(span, { response: { id: part.id, model: part.modelId } });
  } else if (part.type === "finish") {
    Telemetry.addGenAIAnnotations(span, {
      response: { finishReasons: [part.reason] },
      usage: {
        inputTokens: part.usage.inputTokens.total,
        outputTokens: part.usage.outputTokens.total,
      },
    });
  }
};

interface Held {
  readonly ids: Array<string>;
  readonly answers: Map<string, CallToolResult>;
  readonly waiting: Map<number, (answer: CallToolResult) => void>;
  served: number;
}

interface Conversation {
  readonly query: Query;
  readonly send: (message: SDKUserMessage) => void;
  readonly model: string;
  readonly effort: Effort | undefined;
  readonly instructions: string;
  readonly tools: string;
  readonly held: Held;
  readonly thread: string;
  session: string | undefined;
  last: string | undefined;
  idle: Fiber.Fiber<void> | undefined;
}

type Copy = "none" | "aside" | "kept";

const toolPrefix = "mcp__lumkin__";

const parameters = (json: string): unknown => {
  try {
    return json === "" ? {} : JSON.parse(json);
  } catch {
    return null;
  }
};

const resultText = (part: Prompt.ToolResultPart) =>
  typeof part.result === "string" ? part.result : JSON.stringify(part.result);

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

const userContent = (
  results: ReadonlyArray<Prompt.ToolResultPart>,
  rest: ReadonlyArray<Prompt.Message>,
): SDKUserMessage["message"]["content"] => {
  const request = toRequest(rest);
  const only = request[0];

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

export class ClaudeConversations extends Context.Service<
  ClaudeConversations,
  {
    readonly reply: (
      thread: string,
      model: string,
      effort: Effort | undefined,
      options: LanguageModel.ProviderOptions,
    ) => Stream.Stream<Response.StreamPartEncoded, AiError.AiError>;
    readonly object: (
      thread: string,
      model: string,
      effort: Effort | undefined,
      options: LanguageModel.ProviderOptions,
    ) => Effect.Effect<Array<Response.PartEncoded>, AiError.AiError>;
    readonly contextWindow: (model: string) => number | undefined;
    readonly models: Effect.Effect<ReadonlyArray<ModelInfo>, AiError.AiError>;
  }
>()("lumkin/model/ClaudeConversations") {
  static readonly layer = (extraEnv?: Readonly<Record<string, string>>) =>
    Layer.effect(ClaudeConversations, make(extraEnv));
}

export const make = Effect.fn("claudeConversations.make")(function* (
  extraEnv: Readonly<Record<string, string>> = {},
) {
  const claudeCode = yield* ClaudeCode;
  const scope = yield* Effect.scope;
  const cwd = claudeCode.directory;
  const conversations = new Map<string, Conversation>();
  const windows = new Map<string, number>();

  const shut = (conversation: Conversation) =>
    Effect.gen(function* () {
      yield* Effect.tryPromise(() => conversation.query.interrupt()).pipe(
        Effect.timeout(stopWithin),
        Effect.ignore,
      );
      yield* Effect.promise(() => conversation.query.return(undefined));
    });

  const close = (thread: string) =>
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
    thread: string,
    copy: Copy = "none",
    shape?: Record<string, unknown>,
  ) {
    const executable = yield* Effect.mapError(claudeCode.executable, ({ message }) =>
      failure(message),
    );
    const [{ query }, { McpServer }, { CallToolRequestSchema, ListToolsRequestSchema }] =
      yield* Effect.tryPromise({
        try: async () => {
          await mkdir(cwd, { recursive: true });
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
    const server = new McpServer(
      { name: "lumkin", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    server.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: offered.map((tool) => ({
        ...tool,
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
          ...(copy === "aside" ? { forkSession: mark !== undefined, persistSession: false } : {}),
          ...(copy === "kept" ? { forkSession: true } : {}),
          ...(shape === undefined ? {} : { outputFormat: { type: "json_schema", schema: shape } }),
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

  const turn = (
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
                return yield* failed(
                  text,
                  received.terminal_reason,
                  category,
                  resetsAt,
                  received.stop_reason,
                );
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

  const replyAfter = (
    { mark, after }: { readonly mark: Mark | undefined; readonly after: Prompt.Prompt["content"] },
    thread: string,
    model: string,
    effort: Effort | undefined,
    options: LanguageModel.ProviderOptions,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        Telemetry.addGenAIAnnotations(options.span, {
          provider: { name: "anthropic" },
          operation: { name: "chat" },
          request: { model },
        });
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
        const results = resultsIn(after[0]);
        const rest = results.length > 0 ? after.slice(1) : after;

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
            (results.length > 0 && rest.length > 0))
        ) {
          yield* close(thread);
          conversation = undefined;
        }

        const copy =
          mark !== undefined && (mark.thread !== thread || results.length > 0) ? "kept" : "none";
        const current =
          conversation ??
          (yield* start(model, effort, instructions, options.tools, mark, thread, copy));
        conversations.set(thread, current);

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
    );

  const reply = (
    thread: string,
    model: string,
    effort: Effort | undefined,
    options: LanguageModel.ProviderOptions,
  ) =>
    replyAfter(sync(options.prompt.content), thread, model, effort, options).pipe(
      Stream.catchIf(lostItsSession, () =>
        replyAfter(fromTheStart(options.prompt.content), thread, model, effort, options),
      ),
      Stream.tap((part) => Effect.sync(() => annotateReply(options.span, part))),
      Stream.withSpan("claudeConversations.reply"),
    );

  const object = Effect.fn("claudeConversations.object")(function* (
    thread: string,
    model: string,
    effort: Effort | undefined,
    { prompt, responseFormat, span }: LanguageModel.ProviderOptions,
  ) {
    if (responseFormat.type !== "json") {
      return yield* failure("Claude Code is only asked for streamed replies.");
    }
    Telemetry.addGenAIAnnotations(span, {
      provider: { name: "anthropic" },
      operation: { name: "chat" },
      request: { model },
    });
    const [first, ...rest] = prompt.content;
    const shape = Tool.getJsonSchemaFromSchema(responseFormat.schema, {
      transformer: toCodecAnthropic,
    });
    const aside = yield* start(
      model,
      effort,
      first?.role === "system" ? first.content : "",
      [],
      undefined,
      thread,
      "aside",
      { ...shape },
    );

    return yield* Effect.gen(function* () {
      let category: string | undefined;
      let resetsAt: number | undefined;

      aside.send({
        type: "user",
        message: { role: "user", content: userContent([], rest) },
        parent_tool_use_id: null,
      });

      for (;;) {
        const next = yield* Effect.tryPromise({
          try: () => aside.query.next(),
          catch: (error) => failure(`Claude Code stopped: ${String(error)}`),
        });
        if (next.done === true) {
          return yield* failure("Claude Code ended before it replied.");
        }
        const received: SDKMessage = next.value;

        if (received.type === "assistant") {
          category = received.error ?? category;
        } else if (
          received.type === "rate_limit_event" &&
          received.rate_limit_info.status === "rejected"
        ) {
          resetsAt = received.rate_limit_info.resetsAt;
        } else if (received.type === "result") {
          if (received.subtype !== "success" || received.is_error) {
            const text =
              received.subtype === "success" ? received.result : received.errors.join("; ");
            yield* Effect.logWarning(`Claude Code couldn't answer: ${text}`);
            return yield* failed(
              text,
              received.terminal_reason,
              category,
              resetsAt,
              received.stop_reason,
            );
          }
          if (received.structured_output === undefined) {
            return yield* failure("Claude Code answered without the fields it was asked for.");
          }
          const { usage } = received;
          const cacheRead = usage.cache_read_input_tokens;
          const cacheWrite = usage.cache_creation_input_tokens;
          const text = {
            type: "text",
            text: JSON.stringify(received.structured_output),
          } satisfies Response.PartEncoded;
          const finish = {
            type: "finish",
            reason: "stop",
            usage: {
              inputTokens: {
                uncached: usage.input_tokens,
                total: usage.input_tokens + cacheRead + cacheWrite,
                cacheRead,
                cacheWrite,
              },
              outputTokens: { total: usage.output_tokens },
            },
          } satisfies Response.PartEncoded;

          annotateReply(span, finish);

          return [text, finish];
        }
      }
    }).pipe(Effect.ensuring(shut(aside)));
  });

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
    object,
    contextWindow: (model) => windows.get(model),
    models,
  });
});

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
        contextWindow: contextWindow(options.model),
        connection: "claude_plan" as const,
        effort: options.effort,
      })),
    ),
    Layer.effect(
      LanguageModel.LanguageModel,
      Effect.gen(function* () {
        const thread = yield* CurrentThread;
        const { reply, object } = yield* ClaudeConversations;

        return yield* LanguageModel.make({
          streamText: (provider) => reply(thread, options.model, options.effort, provider),
          generateText: (provider) => object(thread, options.model, options.effort, provider),
          codecTransformer: toCodecAnthropic,
        });
      }),
    ),
  );
