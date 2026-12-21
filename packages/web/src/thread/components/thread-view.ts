import { Command, Component, Mount, UiSchema, type View } from "@effect/ui";
import { Html, HtmlCommand, HtmlSubscription, Markdown, MarkdownParser } from "@effect/ui/html";
import { DateTime, Effect, Option, Queue, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { Ask, type Connection, filesPerMessage, LumkinApi, maxUploadBytes } from "@lumkin/api";
import { StoredFile as FilePart } from "@lumkin/api/content.ts";

import {
  dayOf,
  exchanges,
  firstNew,
  folded,
  isAnswer,
  parentOf,
  project,
  replyKeys,
  threadLines,
  runningStep,
  summaryOf,
  withSent,
  type Item,
  type ThreadOn,
  type ToolWords,
} from "#domain/thread.ts";
import { failureWords, type Why } from "#domain/failures.ts";
import { Flame } from "#components/flame.ts";
import { Check } from "#components/icons.ts";
import { PinnedAsks } from "./pinned-asks.ts";
import { SetupDrawer } from "./setup-drawer.ts";
import { Attached, pictures, SentFile, tooLarge } from "./attachments.ts";
import { canSend, Composer, type ComposerMessages } from "./composer.ts";
import { ModelCard, startFor } from "./model-card.ts";
import { ToolOutput } from "./tool-output.ts";
import { TelegramDisconnected } from "./disconnected.ts";
import { ModelDisconnected } from "./model-disconnected.ts";
import { ReadEarlier } from "#queries/earlier-events.ts";
import { ReadMessage } from "#queries/read-message.ts";
import { ReadThread, ThreadId } from "#queries/read-thread.ts";

export const ThreadViewMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
  UpdatedDraft: { text: Schema.String },
  RemovedFile: { key: Schema.String },
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  DraggedFilesIn: {},
  DraggedFilesOut: {},
  ShowedPreview: { key: Schema.String, url: Schema.String },
  UploadProgressed: { key: Schema.String, progress: Schema.Finite },
  Uploaded: { key: Schema.String, hash: Schema.String },
  FailedUpload: { key: Schema.String, failure: Schema.String },
  RequestedSend: {},
  SucceededSendMessage: { key: Schema.String, queueId: Schema.Int, time: Schema.Number },
  StartedThread: {
    key: Schema.String,
    queueId: Schema.Int,
    time: Schema.Number,
    id: Schema.Int,
  },
  FailedSendMessage: { key: Schema.String, text: Schema.String },
  ScrolledThread: { atLatest: Schema.Boolean },
  Waited: { key: Schema.String, seconds: Schema.Int },
  ClickedJumpToLatest: {},
  RequestedStop: {},
  FinishedStop: { stopped: Schema.Boolean },
  ConnectedModel: {},
  WaitedToWelcome: {},
  Welcomed: {},
  RequestedReconnect: { connection: Schema.String },
  RequestedTelegramReconnect: { username: Schema.String },
  CancelledTelegramReconnect: {},
  ToggledAsk: { key: Schema.String },
  OpenedDrawer: { ask: Ask },
  ClosedDrawer: {},
  ClickedThread: { id: Schema.Int },
  ClickedReply: { eventId: Schema.Int },
  Looked: { visible: Schema.NullOr(Schema.Boolean) },
  NearedEarlier: {},
});

export const ThreadViewEvents = UiSchema.TaggedEnum({
  OpenedThread: { id: Schema.Int },
  OpenedReply: { eventId: Schema.Int },
  StartedThread: { id: Schema.Int },
});

const SendTo = Schema.Union([ThreadId, Schema.Struct({ on: Schema.Int })]);

export class SendMessage extends Command.Service<SendMessage>()("thread/SendMessage", {
  args: {
    thread: SendTo,
    key: Schema.String,
    text: Schema.String,
    files: Schema.Array(FilePart),
  },
  success: ThreadViewMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, key: shown, text, files }) => {
        const key = crypto.randomUUID();
        const to =
          typeof thread === "object"
            ? Effect.map(
                lumkin.threads.start({ payload: { parentEventId: thread.on } }),
                ({ id }) => id,
              )
            : Effect.succeed(thread);

        return Effect.flatMap(to, (id) =>
          lumkin.threads
            .send({
              params: { id },
              headers: { "idempotency-key": key },
              payload: {
                content: [
                  ...(text === "" ? [] : [{ type: "text" as const, text }]),
                  ...files.map(({ hash, name }) => ({
                    type: "file" as const,
                    hash,
                    ...(name === undefined ? {} : { name }),
                  })),
                ],
              },
            })
            .pipe(
              Effect.map(({ id: queueId, createdAt: time }) =>
                typeof thread === "object" && typeof id === "number"
                  ? ThreadViewMessage.StartedThread({ key: shown, queueId, time, id })
                  : ThreadViewMessage.SucceededSendMessage({ key: shown, queueId, time }),
              ),
            ),
        ).pipe(
          Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
          Effect.match({
            onSuccess: (sent) => sent,
            onFailure: () => ThreadViewMessage.FailedSendMessage({ key: shown, text }),
          }),
        );
      };
    }),
  );
}

export class UploadFile extends Command.Service<UploadFile>()("thread/UploadFile", {
  args: { key: Schema.String, file: Schema.instanceOf(File) },
  success: ThreadViewMessage,
  stream: true,
  group: ["key"],
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ key, file }) =>
      Stream.callback<typeof ThreadViewMessage.Type>(
        Effect.fnUntraced(function* (queue) {
          const request = new XMLHttpRequest();
          const say = (message: typeof ThreadViewMessage.Type) => Queue.offerUnsafe(queue, message);
          const failed = (failure: string) => {
            say(ThreadViewMessage.FailedUpload({ key, failure }));
            Queue.endUnsafe(queue);
          };

          if (pictures.has(file.type)) {
            const url = URL.createObjectURL(file);
            say(ThreadViewMessage.ShowedPreview({ key, url }));
            yield* Effect.addFinalizer(() => Effect.sync(() => URL.revokeObjectURL(url)));
          }

          request.upload.addEventListener("progress", ({ loaded, total }) =>
            say(ThreadViewMessage.UploadProgressed({ key, progress: loaded / total })),
          );
          request.addEventListener("load", () => {
            if (request.status === 201) {
              say(ThreadViewMessage.Uploaded({ key, hash: JSON.parse(request.response).hash }));
              return Queue.endUnsafe(queue);
            }
            failed(
              request.status === 413 ? tooLarge : "Couldn't upload. Remove it, and try again.",
            );
          });
          request.addEventListener("error", () =>
            failed("Couldn't upload. Check your connection, remove it, and try again."),
          );
          request.open("POST", "/files");
          request.setRequestHeader("content-type", file.type || "application/octet-stream");
          request.send(file);

          yield* Effect.addFinalizer(() => Effect.sync(() => request.abort()));
        }),
      ),
    ),
  );
}

export class StopTurn extends Command.Service<StopTurn>()("thread/StopTurn", {
  args: { thread: ThreadId },
  success: ThreadViewMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread }) =>
        lumkin.threads.stop({ params: { id: thread } }).pipe(
          Effect.match({
            onSuccess: () => ThreadViewMessage.FinishedStop({ stopped: true }),
            onFailure: () => ThreadViewMessage.FinishedStop({ stopped: false }),
          }),
        );
    }),
  );
}

export class MarkRead extends Command.Service<MarkRead>()("thread/MarkRead", {
  args: { thread: Schema.Int, upTo: Schema.Int },
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, upTo }) =>
        Effect.ignore(lumkin.threads.markRead({ params: { id: thread }, payload: { upTo } }));
    }),
  );
}

export const WaitToWelcome = Command.make("WaitToWelcome", { args: { ms: Schema.Int } }, ({ ms }) =>
  Effect.as(Effect.sleep(ms), ThreadViewMessage.WaitedToWelcome()),
);

const near = 24;
const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

export const Counting = Mount.makeStream("Counting", {}, () =>
  Stream.fromSchedule(Schedule.spaced("1 second")).pipe(Stream.map((count) => count + 1)),
);

export const NearEarlier = Mount.makeStream("NearEarlier", {}, (element: HTMLElement) =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some(({ isIntersecting }) => isIntersecting)) {
              Queue.offerUnsafe(queue, undefined);
            }
          },
          { root: element.closest(".scroller"), rootMargin: "150% 0px 0px" },
        );
        observer.observe(element);
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ),
  ),
);

export const FollowLatest = Mount.makeStream(
  "FollowLatest",
  { args: { sent: Schema.NullOr(Schema.String), unread: Schema.NullOr(Schema.String) } },
  (scroller: HTMLElement, _args, changes) =>
    Stream.callback<boolean>(
      Effect.fnUntraced(function* (queue) {
        const column = scroller.querySelector<HTMLElement>(":scope > .column");
        if (column === null) {
          return;
        }
        const still = matchMedia("(prefers-reduced-motion: reduce)");
        const topOf = (element: HTMLElement) =>
          scroller.scrollTop +
          element.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top;
        const end = () => scroller.scrollHeight - scroller.clientHeight;
        let followedTo = end();
        const distance = () => Math.min(followedTo, end()) - scroller.scrollTop;
        const replyStart = () => {
          const exchanges = column.querySelectorAll<HTMLElement>(":scope > .exchange");
          const last = exchanges[exchanges.length - 1];
          const yours = last?.querySelectorAll<HTMLElement>(":scope > .you");
          const start =
            yours === undefined || yours.length === 0
              ? last?.firstElementChild
              : yours[yours.length - 1]?.nextElementSibling;
          return start instanceof HTMLElement ? start : null;
        };

        let stuck = true;
        let atLatest = true;
        let held: number | null = null;
        let sent: string | null = null;
        let unread: string | null = null;
        let placing = false;
        const firstMessage = () =>
          column.querySelector<HTMLElement>(":scope > .exchange > :not(.day, .new-rule)");
        const placeOf = (element: HTMLElement | null) =>
          element === null
            ? { inView: 0, inThread: 0 }
            : { inView: element.getBoundingClientRect().top, inThread: topOf(element) };
        let first = firstMessage();
        let was = placeOf(first);

        const remember = () => {
          first = firstMessage();
          was = placeOf(first);
        };
        const isEarlier = (node: Node) =>
          first !== null &&
          first.isConnected &&
          (node.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        const keepPlace = () => {
          if (first !== null && first.isConnected && first !== firstMessage()) {
            const { inView, inThread } = placeOf(first);
            const added = inThread - was.inThread;
            followedTo += added;
            held = held === null ? null : held + added;
            scroller.scrollTop += inView - was.inView;
          }
          remember();
        };
        const report = () => {
          const now = distance() < near;
          if (now !== atLatest) {
            atLatest = now;
            Queue.offerUnsafe(queue, now);
          }
        };
        const settle = () => {
          remember();
          stuck = distance() < near || (held !== null && Math.abs(scroller.scrollTop - held) < 1);
          report();
        };
        const place = () => {
          const rule = column.querySelector<HTMLElement>(":scope .new-rule");
          if (rule === null) {
            return;
          }
          placing = false;
          const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
          const top = topOf(rule) - rem;
          if (top < end()) {
            stuck = false;
            held = null;
            scroller.scrollTop = top;
          }
          report();
        };
        const follow = () => {
          catchUp();
          remember();
        };
        const catchUp = () => {
          followedTo = end();
          if (placing) {
            place();
            return;
          }
          if (stuck) {
            const start = replyStart();
            const hold = start === null ? null : topOf(start);
            const readOn = hold === null || scroller.scrollTop > hold + 1;
            const top = readOn ? end() : Math.min(end(), hold);

            held = !readOn && hold < end() ? hold : null;
            if (top > scroller.scrollTop) {
              scroller.scrollTop = top;
            }
          }
          report();
        };
        const rise = (records: ReadonlyArray<MutationRecord>) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              const parent = node.parentElement;
              if (
                node instanceof HTMLElement &&
                !isEarlier(node) &&
                (parent === column || parent?.parentElement === column)
              ) {
                node.animate(
                  [
                    { opacity: 0, transform: still.matches ? "none" : "translateY(0.5rem)" },
                    { opacity: 1, transform: "none" },
                  ],
                  { duration: 420, easing: ease },
                );
              }
            }
          }
        };

        scroller.scrollTop = scroller.scrollHeight;
        const resized = new ResizeObserver(follow);
        resized.observe(column);
        resized.observe(scroller);
        const arrived = new MutationObserver((records) => {
          rise(records);
          keepPlace();
        });
        arrived.observe(column, { childList: true, subtree: true });
        scroller.addEventListener("scroll", settle, { passive: true });

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            resized.disconnect();
            arrived.disconnect();
            scroller.removeEventListener("scroll", settle);
          }),
        );

        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            if (args.sent !== null && args.sent !== sent) {
              stuck = true;
              held = null;
              scroller.scrollTop = end();
            }
            sent = args.sent;
            if (args.unread !== null && args.unread !== unread) {
              placing = true;
              place();
            }
            unread = args.unread;
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

export const latest = Html.ref("latest", "div");

interface Clock {
  readonly now: number;
  readonly timeZone: string;
}

const zoned = (time: number, { timeZone }: Clock) => DateTime.makeZonedUnsafe(time, { timeZone });

const dayLabel = (day: number, clock: Clock) => {
  const ago = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return ago === 0
    ? "Today"
    : ago === 1
      ? "Yesterday"
      : DateTime.format(zoned(day, clock), { weekday: "long", day: "numeric", month: "long" });
};

const timeOf = (time: number, clock: Clock) =>
  DateTime.format(zoned(time, clock), { hour: "numeric", minute: "2-digit" });

const resetsAt = (time: number, clock: Clock) => {
  const days = Math.round(
    (dayOf(time, clock.timeZone) - dayOf(clock.now, clock.timeZone)) / 86_400_000,
  );
  const at = `at ${timeOf(time, clock)}`;

  return days <= 0
    ? at
    : days < 7
      ? `on ${DateTime.format(zoned(time, clock), { weekday: "long" })} ${at}`
      : `on ${DateTime.format(zoned(time, clock), { day: "numeric", month: "long" })} ${at}`;
};

const greeting = (clock: Clock) => {
  const hour = DateTime.getPart(zoned(clock.now, clock), "hour");

  return hour >= 5 && hour < 12
    ? "Good morning."
    : hour >= 12 && hour < 18
      ? "Good afternoon."
      : "Good evening.";
};

const parsed = new Map<string, Markdown.Document>();
const documentOf = (text: string) => {
  let document = parsed.get(text);
  if (document === undefined) {
    try {
      document = MarkdownParser.parseMarkdown(text);
    } catch {
      document = MarkdownParser.parseMarkdown("");
    }
    parsed.set(text, document);
  }
  return document;
};

type H = Html.H<typeof ThreadViewMessage.Type>;

const plainInline = (inline: Markdown.Inline): string => {
  switch (inline._tag) {
    case "Text":
    case "InlineCode":
      return inline.value;
    case "HardBreak":
      return " ";
    case "Image":
      return inline.alt;
    default:
      return inline.content.map(plainInline).join("");
  }
};

const plainBlock = (block: Markdown.Block): ReadonlyArray<string> => {
  switch (block._tag) {
    case "Heading":
    case "Paragraph":
      return [block.content.map(plainInline).join("")];
    case "CodeBlock":
      return [block.value];
    case "List":
      return block.items.flatMap((item) => item.blocks.flatMap(plainBlock));
    case "Blockquote":
    case "Island":
      return block.blocks.flatMap(plainBlock);
    case "Table":
      return [block.headerRow, ...block.bodyRows].map((row) =>
        row.cells.map((cell) => cell.content.map(plainInline).join("")).join(" "),
      );
    case "ThematicBreak":
      return [];
  }
};

const previewLength = 200;

const plainOf = (text: string) => {
  const blocks = documentOf(text).blocks;
  const plain = (blocks.length === 0 ? text : blocks.flatMap(plainBlock).join(" "))
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > previewLength ? `${plain.slice(0, previewLength - 1)}…` : plain;
};

const Chevron = (h: H) =>
  h.svg
    .class("chevron")
    .attrs({ viewBox: "0 0 12 12", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M4.5 2.5 8 6l-3.5 3.5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const EarlierFailed = (h: H) =>
  h.p
    .key("earlier-failed")
    .class("failed", "earlier-failed")
    .attr("role", "status")
    .children(
      "Earlier messages didn't load. ",
      h.button
        .class("inline")
        .attr("type", "button")
        .on("click", ThreadViewMessage.NearedEarlier())
        .children("Try again"),
    );

const ReplyIcon = (h: H) =>
  h.svg
    .class("reply-icon")
    .attrs({ viewBox: "0 0 12 12", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M4.5 3 1.5 6l3 3M1.5 6H7a3 3 0 0 1 3 3v.5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.4",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const countWords = (count: number) => `${count} ${count === 1 ? "reply" : "replies"}`;

const ThreadLine = (h: H, thread: ThreadOn, current: boolean) => {
  const marked = !current && (thread.unread || thread.asking);
  const doing = thread.asking ? "Waiting for you" : thread.working && "Lumkin is replying";

  return (
    (thread.replies > 0 || thread.working) &&
    h.button
      .key(`thread-${thread.id}`)
      .class("thread-line", current && "current", marked && "unread")
      .attrs({
        type: "button",
        title: thread.asking
          ? "Lumkin is waiting for your answer in this thread"
          : thread.working
            ? "Lumkin is replying in this thread"
            : "Open the thread",
        "aria-label": [
          thread.unread && !current && "New replies",
          thread.replies > 0 && countWords(thread.replies),
          doing !== false ? doing : thread.latest !== null && `Latest: ${plainOf(thread.latest)}`,
        ]
          .filter((part) => part !== false)
          .join(". "),
      })
      .on("click", ThreadViewMessage.ClickedThread({ id: thread.id }))
      .children(
        marked ? h.span.class("dot") : ReplyIcon(h),
        thread.replies > 0 && h.span.class("count").children(countWords(thread.replies)),
        thread.asking
          ? h.span.class("preview").children("Waiting for you")
          : thread.working
            ? h.span.class("preview").children("Replying…")
            : thread.latest !== null && h.span.class("preview").children(plainOf(thread.latest)),
      )
  );
};

type ThreadLineNode = ReturnType<typeof ThreadLine>;

const Words = (h: H, words: ToolWords, done: boolean) =>
  h.span
    .class("words")
    .children(
      done ? words.did : words.doing,
      words.code !== undefined && " ",
      words.code !== undefined && h.code(words.code),
    );

const keeps = () => undefined;
const views = {
  Link: (
    h: H,
    { title, url }: Markdown.Link,
    content: Markdown.InlineContent<typeof ThreadViewMessage.Type>,
  ) =>
    h.a
      .attr("href", url)
      .attr("title", Option.getOrUndefined(title))
      .on("click", keeps)
      .children(content),
  CodeBlock: (h: H, { value }: Markdown.CodeBlock) =>
    h.pre.on("click", keeps).children(h.code.children(value)),
};

const Said = (h: H, text: string) => {
  const document = documentOf(text);

  return document.blocks.length === 0 ? h.p(text) : Markdown.viewBlocks(h, document, { views });
};

const ReplyButton = (h: H, eventId: number) =>
  h.button
    .class("reply")
    .attrs({ type: "button", title: "Reply in thread", "aria-label": "Reply in thread" })
    .on("click", ThreadViewMessage.ClickedReply({ eventId }))
    .children(ReplyIcon(h));

const Avatar = (h: H, working: boolean) =>
  h.div.class("avatar", working && "working").children(Flame(h));

const lasted = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

type Waited = { readonly key: string; readonly seconds: number } | null;

const ThinkingWords = (h: H, key: string, waited: Waited) => {
  const seconds = waited?.key === key ? waited.seconds : 0;

  return h.span
    .key(key)
    .onMount(Counting().pipe(Mount.map((seconds) => ThreadViewMessage.Waited({ key, seconds }))))
    .children("Thinking", seconds >= 5 && ` · ${lasted(seconds)}`);
};

const Thinking = (h: H, key: string, waited: Waited) =>
  h.div
    .key(key)
    .class("lumkin", "last")
    .children(
      Avatar(h, true),
      h.div
        .class("message")
        .children(h.div.class("bubble", "paper", "doing").children(ThinkingWords(h, key, waited))),
    );

type Steps = Extract<Item, { kind: "steps" }>;
type At = typeof ThreadId.Type | null;

const StepsLine = (
  h: H,
  item: Steps,
  clock: Clock,
  open: ReadonlyArray<string>,
  waited: Waited,
  at: At,
) => {
  const isOpen = open.includes(item.key);
  const step = item.running ? runningStep(item.steps) : null;

  return h.div
    .key(item.key)
    .class("tool", "steps", "opens", isOpen && "open")
    .children(
      h.button
        .class("tool-head")
        .attrs({ type: "button", "aria-expanded": String(isOpen) })
        .on("click", ThreadViewMessage.ClickedTool({ key: item.key }))
        .children(
          h.span
            .class("label")
            .children(
              !item.running
                ? summaryOf(item.steps)
                : step !== null
                  ? Words(h, step.words, false)
                  : item.pending !== null
                    ? ThinkingWords(h, item.pending, waited)
                    : "Thinking",
            ),
          Chevron(h),
        ),
      isOpen &&
        h.div
          .class("steps-list")
          .attrs({ role: "group", "aria-label": "Steps" })
          .children(item.steps.map((step) => Line(h, step, clock, open, at))),
    );
};

const Line = (
  h: H,
  item: Item,
  clock: Clock,
  open: ReadonlyArray<string>,
  at: At,
  thread: ThreadLineNode = false,
) => {
  switch (item.kind) {
    case "day":
      return h.div.key(item.key).class("day").children(dayLabel(item.day, clock));
    case "you": {
      const bubble =
        (item.text !== "" || item.files.length === 0) &&
        h.div
          .class("bubble", "filled")
          .children(item.time !== null && h.time.children(timeOf(item.time, clock)), item.text);

      return h.div
        .key(item.key)
        .class("you")
        .children(
          item.files.length > 0 &&
            h.div.class("sent-files").children(item.files.map((file) => SentFile(h, file))),
          bubble !== false && thread !== false
            ? h.div.class("threaded").children(bubble, thread)
            : bubble,
          bubble === false && thread,
        );
    }
    case "said":
      return h.div.key(item.key).class("said").children(Said(h, item.text));
    case "thought": {
      const more = item.text !== "";
      const isOpen = more && open.includes(item.key);

      return h.div
        .key(item.key)
        .class("tool", "thought", more && "opens", isOpen && "open")
        .children(
          h.button
            .class("tool-head")
            .attrs({ type: "button", "aria-expanded": String(isOpen) })
            .disabled(!more)
            .on("click", ThreadViewMessage.ClickedTool({ key: item.key }))
            .children(h.span.class("label").children(item.heading ?? "Thought"), Chevron(h)),
          isOpen && h.div.class("thought-text").children(Said(h, item.text)),
        );
    }
    case "tool": {
      const done = item.state === "done";
      const stopped = item.state === "stopped";
      const skipped = item.state === "skipped";
      const waiting = item.state === "waiting";
      const opens = done || (item.words.code ?? "") !== "";
      const isOpen = opens && open.includes(item.key);

      return h.div
        .key(item.key)
        .class("tool", opens && "opens", isOpen && "open")
        .children(
          h.button
            .class("tool-head")
            .attrs({ type: "button", "aria-expanded": String(isOpen) })
            .disabled(!opens)
            .on("click", ThreadViewMessage.ClickedTool({ key: item.key }))
            .children(
              h.span
                .class("label")
                .children(
                  Words(h, item.words, done),
                  item.failed && h.span.class("flag").children(" · failed"),
                  stopped && h.span.class("aside").children(" · stopped"),
                  skipped && h.span.class("aside").children(" · skipped"),
                  waiting && h.span.class("aside").children(" · waiting for you"),
                ),
              Chevron(h),
            ),
          isOpen &&
            at !== null &&
            item.outputIn !== null &&
            ToolOutput(h, { key: "output", props: { thread: at, eventId: item.outputIn } }),
        );
    }
    case "connected":
      return h.p
        .key(item.key)
        .class("connected-line")
        .attr("role", "status")
        .children(Check(h), item.words);
    case "pending":
    case "steps":
      return null;
    case "failed":
      return h.p
        .key(item.key)
        .class("failed")
        .children(...Failure(h, item.why, clock));
    case "stopped":
      return h.p.key(item.key).class("stopped").children("Stopped.");
  }
};

type Reply = {
  readonly tap: typeof ThreadViewMessage.Type;
  readonly start: number | null;
} | null;

const Bubble = (
  h: H,
  item: Extract<Item, { kind: "said" }>,
  steps: ReturnType<typeof StepsLine> | false,
  options: {
    readonly last: boolean;
    readonly working: boolean;
    readonly thread: ThreadLineNode;
    readonly reply: Reply;
  },
) => {
  const { last, working, thread, reply } = options;
  const bubble = h.div.class("bubble", "paper", "said", reply !== null && "taps");

  return h.div
    .key(item.key)
    .class("lumkin", last && "last")
    .children(
      last && Avatar(h, working),
      h.div
        .class("message", thread !== false && "threaded")
        .children(
          (reply === null
            ? bubble
            : bubble.on("click", ({ pointerType }) =>
                pointerType === "touch" ? reply.tap : undefined,
              )
          ).children(steps, Said(h, item.text)),
          thread === false && reply?.start != null && ReplyButton(h, reply.start),
          thread,
        ),
    );
};

const StepsBubble = (h: H, item: Steps, last: boolean, line: ReturnType<typeof StepsLine>) =>
  h.div
    .key(item.key)
    .class("lumkin", last && "last")
    .children(
      last && Avatar(h, item.running),
      h.div
        .class("message")
        .children(h.div.class("bubble", "paper", item.running && "doing").children(line)),
    );

const isBubble = (item: Item | undefined) =>
  item?.kind === "said" || item?.kind === "pending" || item?.kind === "steps";

const Failure = (h: H, why: Why | null, clock: Clock) => {
  const words = failureWords(why, {
    resets: (time) => resetsAt(time, clock),
    until: (time) => timeOf(time, clock),
  });
  const said = (first: string, ...then: View.Children<typeof ThreadViewMessage.Type, never>) => [
    `${first} `,
    h.span.children(...then),
  ];

  if (words.reconnect !== null) {
    return said(
      words.said,
      h.button
        .class("inline")
        .attr("type", "button")
        .on("click", ThreadViewMessage.RequestedReconnect({ connection: words.reconnect }))
        .children("Reconnect"),
      ", then send a message to carry on.",
    );
  }
  return [
    ...said(words.said, words.next),
    words.detail !== null && h.span.class("said-why").children(words.detail),
  ];
};

const needsModel = (
  thread: AsyncResult.AsyncResult<
    { readonly connections: ReadonlyArray<typeof Connection.Type> },
    unknown
  >,
) =>
  AsyncResult.isSuccess(thread) && !thread.value.connections.some(({ kind }) => kind === "model");

const onComposer: ComposerMessages<typeof ThreadViewMessage.Type> = {
  typed: (text) => ThreadViewMessage.UpdatedDraft({ text }),
  picked: (files) => ThreadViewMessage.PickedFiles({ files }),
  removed: (key) => ThreadViewMessage.RemovedFile({ key }),
  send: ThreadViewMessage.RequestedSend(),
  stop: ThreadViewMessage.RequestedStop(),
  jump: ThreadViewMessage.ClickedJumpToLatest(),
};

export const ThreadView = Html.component({
  name: "ThreadView",
  props: Schema.Struct({
    thread: Schema.NullOr(ThreadId),
    on: Schema.NullOr(Schema.Int),
    open: Schema.NullOr(Schema.Int),
    showing: Schema.NullOr(Schema.Int),
    now: Schema.Number,
    timeZone: Schema.String,
    enterSends: Schema.Boolean,
    origin: Schema.String,
  }),
  model: Schema.Struct({
    open: Schema.Array(Schema.String),
    draft: Schema.String,
    notice: Schema.NullOr(Schema.String),
    count: Schema.Int,
    sent: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        text: Schema.String,
        files: Schema.Array(FilePart),
        queueId: Schema.NullOr(Schema.Int),
        time: Schema.NullOr(Schema.Number),
      }),
    ),
    attached: Schema.Array(Attached),
    attachedCount: Schema.Int,
    dropping: Schema.Boolean,
    atLatest: Schema.Boolean,
    waited: Schema.NullOr(Schema.Struct({ key: Schema.String, seconds: Schema.Int })),
    stopping: Schema.Boolean,
    welcome: Schema.NullOr(Schema.Literals(["connected", "fading", "going"])),
    reconnecting: Schema.NullOr(Schema.String),
    reconnectingTelegram: Schema.NullOr(Schema.String),
    expandedAsk: Schema.NullOr(Schema.String),
    drawer: Schema.NullOr(Schema.Struct({ ask: Ask, open: Schema.Boolean })),
    visible: Schema.Boolean,
    ruleFor: Schema.NullOr(Schema.Int),
    newAfter: Schema.NullOr(Schema.Int),
    marked: Schema.Int,
    back: Schema.Boolean,
  }),
  message: ThreadViewMessage,
  events: ThreadViewEvents,
  queries: {
    thread: {
      query: ReadThread,
      args: ({ props }) => (props.thread === null ? undefined : { thread: props.thread }),
      onChange: () => ThreadViewMessage.Looked({ visible: null }),
    },
    main: {
      query: ReadThread,
      args: ({ props }) => (props.thread === "main" ? undefined : { thread: "main" as const }),
    },
    message: {
      query: ReadMessage,
      args: ({ props }) => (props.on === null ? undefined : { eventId: props.on }),
    },
    earlier: {
      query: ReadEarlier,
      args: ({ props, model, queries }) => {
        const { thread } = queries;

        return props.thread === null ||
          !model.back ||
          !AsyncResult.isSuccess(thread) ||
          thread.value.earlier === null
          ? undefined
          : {
              thread: props.thread,
              before: thread.value.earlier,
              showSteps: thread.value.showSteps,
            };
      },
      dropPrevious: true,
      restore: false,
    },
  },
}).make({
  init: () => ({
    open: [],
    draft: "",
    notice: null,
    sent: [],
    count: 0,
    attached: [],
    attachedCount: 0,
    dropping: false,
    atLatest: true,
    waited: null,
    stopping: false,
    welcome: null,
    reconnecting: null,
    reconnectingTelegram: null,
    expandedAsk: null,
    drawer: null,
    visible: true,
    ruleFor: null,
    newAfter: null,
    marked: 0,
    back: false,
  }),
  subscriptions: ({ props }) => [
    props.showing !== null &&
      HtmlSubscription.onVisibility((visible) => ThreadViewMessage.Looked({ visible })),
  ],
  update: {
    ClickedTool: ($, { key }) =>
      $.evolve({
        open: (open) => (open.includes(key) ? open.filter((each) => each !== key) : [...open, key]),
      }),
    UpdatedDraft: ($, { text }) => $.evolve({ draft: text }),
    RemovedFile: ($, { key }) =>
      $.evolve({ attached: (attached) => attached.filter((file) => file.key !== key) }).run(
        Command.interrupt(UploadFile, { key }),
      ),
    PickedFiles: ($, { files }) => {
      if (needsModel($.queries.thread)) {
        return $.model;
      }
      const taken = files
        .slice(0, Math.max(filesPerMessage - $.model.attached.length, 0))
        .map((file, index) => ({ key: `file-${$.model.attachedCount + index + 1}`, file }));
      const fits = taken.filter(({ file }) => file.size <= maxUploadBytes);

      return $.evolve({
        dropping: false,
        attachedCount: (count) => count + taken.length,
        notice: (notice) =>
          taken.length < files.length
            ? `A message can have at most ${filesPerMessage} files.`
            : notice,
        attached: (attached) => [
          ...attached,
          ...taken.map(({ key, file }) => ({
            key,
            name: file.name,
            mediaType: file.type || "application/octet-stream",
            size: file.size,
            preview: null,
            progress: file.size <= maxUploadBytes ? 0 : null,
            hash: null,
            failure: file.size <= maxUploadBytes ? null : tooLarge,
          })),
        ],
      }).run(...fits.map(({ key, file }) => UploadFile.make({ key, file })));
    },
    DraggedFilesIn: ($) => $.evolve({ dropping: true }),
    DraggedFilesOut: ($) => $.evolve({ dropping: false }),
    ShowedPreview: ($, { key, url }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) => (file.key === key ? { ...file, preview: url } : file)),
      }),
    UploadProgressed: ($, { key, progress }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) => (file.key === key ? { ...file, progress } : file)),
      }),
    Uploaded: ($, { key, hash }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) =>
            file.key === key
              ? {
                  ...file,
                  hash,
                  progress: null,
                  preview: pictures.has(file.mediaType) ? `/files/${hash}` : null,
                }
              : file,
          ),
      }),
    FailedUpload: ($, { key, failure }) =>
      $.evolve({
        attached: (attached) =>
          attached.map((file) =>
            file.key === key ? { ...file, progress: null, failure, preview: null } : file,
          ),
      }),
    RequestedSend: ($) => {
      const text = $.model.draft.trim();
      const key = `sent-${$.model.count + 1}`;
      const files = $.model.attached.flatMap(({ hash, name, mediaType, size }) =>
        hash === null ? [] : [{ type: "file" as const, hash, name, mediaType, size }],
      );

      return needsModel($.queries.thread) || !canSend($.model.draft, $.model.attached)
        ? $.model
        : $.evolve({
            draft: "",
            attached: [],
            notice: null,
            sent: (sent) => [...sent, { key, text, files, queueId: null, time: null }],
            count: (count) => count + 1,
          }).run(
            SendMessage.make({
              thread: $.props.thread ?? { on: $.props.on ?? 0 },
              key,
              text,
              files,
            }),
          );
    },
    SucceededSendMessage: ($, { key, queueId, time }) =>
      $.evolve({
        sent: (sent) => sent.map((each) => (each.key === key ? { ...each, queueId, time } : each)),
      }),
    FailedSendMessage: ($, { key, text }) => {
      const files = $.model.sent.find((each) => each.key === key)?.files ?? [];

      return $.evolve({
        sent: (sent) => sent.filter((each) => each.key !== key),
        draft: (draft) => (draft === "" ? text : `${text}\n\n${draft}`),
        attachedCount: (count) => count + files.length,
        attached: (attached) => [
          ...files.map((file, index) => ({
            key: `file-${$.model.attachedCount + index + 1}`,
            name: file.name ?? "Untitled",
            mediaType: file.mediaType,
            size: file.size,
            preview: pictures.has(file.mediaType) ? `/files/${file.hash}` : null,
            progress: null,
            hash: file.hash,
            failure: null,
          })),
          ...attached,
        ],
        notice: "That didn't send. Check your connection, and try again.",
      });
    },
    ScrolledThread: ($, { atLatest }) => $.evolve({ atLatest }),
    Waited: ($, { key, seconds }) => $.evolve({ waited: { key, seconds } }),
    ClickedJumpToLatest: ($) =>
      $.run(
        HtmlCommand.scrollIntoView(latest, () => Component.noop, {
          block: "end",
          behavior: "smooth",
        }),
      ),
    RequestedStop: ($) => {
      const thread = $.props.thread;

      return $.model.stopping || thread === null
        ? $.model
        : $.evolve({ stopping: true, notice: null }).run(StopTurn.make({ thread }));
    },
    FinishedStop: ($, { stopped }) =>
      $.evolve({
        stopping: false,
        notice: stopped ? null : "That didn't stop Lumkin. Check your connection, and try again.",
      }),
    ConnectedModel: ($) => $.evolve({ welcome: "connected" }).run(WaitToWelcome.make({ ms: 900 })),
    WaitedToWelcome: ($) =>
      $.model.welcome === "connected"
        ? $.evolve({ welcome: "fading" }).run(WaitToWelcome.make({ ms: 220 }))
        : $.evolve({ welcome: "going" }),
    Welcomed: ($) => $.evolve({ welcome: null, reconnecting: null }),
    RequestedReconnect: ($, { connection }) => $.evolve({ reconnecting: connection }),
    RequestedTelegramReconnect: ($, { username }) => $.evolve({ reconnectingTelegram: username }),
    CancelledTelegramReconnect: ($) => $.evolve({ reconnectingTelegram: null }),
    ToggledAsk: ($, { key }) =>
      $.evolve({ expandedAsk: (expanded) => (expanded === key ? null : key) }),
    OpenedDrawer: ($, { ask }) => $.evolve({ drawer: { ask, open: true } }),
    ClosedDrawer: ($) =>
      $.evolve({ drawer: (drawer) => (drawer === null ? null : { ...drawer, open: false }) }),
    ClickedThread: ($, { id }) => $.emit(ThreadViewEvents.OpenedThread({ id })),
    Looked: ($, { visible }) => {
      const thread = $.queries.thread;
      const id = $.props.thread;
      const showing = $.props.showing;
      const seen = visible ?? $.model.visible;

      if (!seen || showing === null || typeof id !== "number" || !AsyncResult.isSuccess(thread)) {
        return $.evolve({ visible: seen });
      }
      const { readUpTo, events } = thread.value;
      const before = readUpTo ?? 0;
      const last = events.at(-1)?.id ?? 0;
      const looked = $.evolve({
        visible: seen,
        ruleFor: showing,
        newAfter: (newAfter) =>
          $.model.ruleFor === showing
            ? newAfter
            : events.some((event) => event.id > before && isAnswer(event))
              ? before
              : null,
        marked: (marked) => Math.max(marked, last),
      });

      return last > Math.max(before, $.model.marked)
        ? looked.run(MarkRead.make({ thread: id, upTo: last }).pipe(Command.asNoop))
        : looked;
    },
    NearedEarlier: ($) => ($.model.back ? $.loadMore("earlier") : $.evolve({ back: true })),
    ClickedReply: ($, { eventId }) => $.emit(ThreadViewEvents.OpenedReply({ eventId })),
    StartedThread: ($, { key, queueId, time, id }) =>
      $.evolve({
        sent: (sent) => sent.map((each) => (each.key === key ? { ...each, queueId, time } : each)),
      }).emit(ThreadViewEvents.StartedThread({ id })),
  },
  view: (
    h,
    {
      open,
      draft,
      notice,
      sent,
      attached,
      dropping,
      atLatest,
      waited,
      welcome,
      reconnecting,
      reconnectingTelegram,
      expandedAsk,
      drawer,
      ruleFor,
      newAfter,
      back,
    },
  ) => {
    const main = h.queries.main;
    const message = h.queries.message;
    const thread =
      !AsyncResult.isSuccess(h.queries.thread) &&
      h.props.on !== null &&
      AsyncResult.isSuccess(main) &&
      !AsyncResult.isInitial(message)
        ? AsyncResult.success({
            ...main.value,
            parent: AsyncResult.isSuccess(message) ? message.value : null,
            earlier: null,
            events: [],
            waiting: [],
            asks: [],
            threads: [],
          })
        : h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const parent = loaded ? thread.value.parent : null;
    const earlier = h.queries.earlier;
    const pages = AsyncResult.isSuccess(earlier) ? earlier.value.pages : [];
    const events = loaded
      ? [...pages.toReversed().flatMap((page) => page.events), ...thread.value.events]
      : [];
    const from = parent === null ? undefined : dayOf(parent.createdAt, h.props.timeZone);
    const projected = loaded
      ? project(events, thread.value.waiting, h.props.timeZone, from)
      : { items: [], working: false };
    const closed = needsModel(thread);
    const shown = closed
      ? projected.items.filter((item) => item.kind !== "pending")
      : projected.items;
    const asks = loaded && !closed ? thread.value.asks : [];
    const items = withSent(shown, sent, h.props.now, h.props.timeZone, from);
    const working = !closed && (projected.working || items.length > shown.length);
    const clock = h.props;
    const offline = loaded && !thread.value.connected;
    const showSteps = !loaded || thread.value.showSteps;
    const steps = folded(items, working);
    const groups = exchanges(
      steps.filter(
        (item, index) =>
          showSteps || item.kind !== "steps" || (item.running && steps[index + 1]?.kind !== "said"),
      ),
    );
    const ruled =
      loaded && newAfter !== null && ruleFor === h.props.showing
        ? firstNew(
            groups.flatMap((group) => group.items),
            events,
            newAfter,
          )
        : null;
    const last = groups.at(-1);
    const connections = h.props.thread === "main" && loaded ? thread.value.connections : null;
    const bot = connections?.find((each) => each.kind === "telegram");
    const telegram =
      connections === null
        ? null
        : bot === undefined
          ? reconnectingTelegram
          : bot.refused
            ? bot.account
            : null;
    const model =
      reconnecting === null
        ? connections?.filter((each) => each.kind === "model").find(({ refused }) => refused)
        : undefined;
    const scroller = h.main.class("scroller");
    const at = h.props.thread;
    const start = startFor(reconnecting);
    const modelCard =
      (closed || reconnecting !== null || welcome !== null) &&
      ModelCard(h, {
        key: start,
        props: { start, welcome },
        onEmit: {
          Connected: () => ThreadViewMessage.ConnectedModel(),
          Left: () => ThreadViewMessage.Welcomed(),
        },
      });
    const lines = loaded
      ? threadLines(events, thread.value.threads, sent)
      : new Map<string, ThreadOn>();
    const threadLine = (key: string) => {
      const on = lines.get(key);
      return on !== undefined && ThreadLine(h, on, on.id === h.props.open);
    };
    const replyAt =
      loaded && h.props.thread === "main" ? replyKeys(events) : new Map<string, number>();
    const reply = (key: string): Reply => {
      const on = lines.get(key);
      const eventId = replyAt.get(key);
      return eventId === undefined
        ? null
        : on === undefined
          ? { tap: ThreadViewMessage.ClickedReply({ eventId }), start: eventId }
          : { tap: ThreadViewMessage.ClickedThread({ id: on.id }), start: null };
    };
    const aside = (key: string) => h.div.key(`aside-${key}`).class("lumkin", "aside");
    const drawn = (item: Item, before: Item | undefined, next: Item | undefined) => {
      switch (item.kind) {
        case "pending":
          return Thinking(h, item.key, waited);
        case "steps":
          return next?.kind === "said"
            ? null
            : StepsBubble(h, item, !isBubble(next), StepsLine(h, item, clock, open, waited, at));
        case "said": {
          const steps = before?.kind === "steps" ? before : null;

          return Bubble(h, item, steps !== null && StepsLine(h, steps, clock, open, waited, at), {
            last: !isBubble(next),
            working: steps?.running ?? false,
            thread: threadLine(item.key),
            reply: reply(item.key),
          });
        }
        case "connected":
        case "failed":
        case "stopped":
          return aside(item.key).children(Line(h, item, clock, open, at));
        default:
          return Line(h, item, clock, open, at, threadLine(item.key));
      }
    };
    const replies = AsyncResult.isSuccess(main)
      ? (main.value.threads.find(({ id }) => id === h.props.thread)?.replies ?? 0)
      : 0;
    const on =
      parent !== null &&
      h.div
        .key("on")
        .class("on")
        .children(
          parentOf(parent, h.props.timeZone).map((item, index, all) =>
            drawn(item, all[index - 1], all[index + 1]),
          ),
          replies > 0 && h.div.class("replies-rule").children(countWords(replies)),
        );
    const more = AsyncResult.isSuccess(earlier) ? earlier.value.more._tag : null;
    const didntLoad = more === "Failed" || AsyncResult.isFailure(earlier);
    const canLoad = more === "Available" || (!back && loaded && thread.value.earlier !== null);
    const greets = loaded && items.length === 0 && h.props.thread === "main";
    const introduces = welcome === null ? closed : welcome !== "going";

    const page = h.div.class("thread", offline && "offline", greets && "empty");

    return (
      closed
        ? page
        : page
            .dropTarget({ accepts: ["Files"], dropEffect: "copy" })
            .on("dragenter", ThreadViewMessage.DraggedFilesIn())
            .on("dragleave", ThreadViewMessage.DraggedFilesOut())
            .on("drop", ({ files }) => ThreadViewMessage.PickedFiles({ files }))
    ).children(
      (loaded
        ? scroller.onMount(
            FollowLatest({ sent: sent.at(-1)?.key ?? null, unread: ruled }).pipe(
              Mount.map((atLatest) => ThreadViewMessage.ScrolledThread({ atLatest })),
            ),
          )
        : scroller
      ).children(
        canLoad &&
          h.div
            .key("earlier")
            .onMount(NearEarlier().pipe(Mount.map(() => ThreadViewMessage.NearedEarlier()))),
        h.div
          .class("column")
          .ref(latest)
          .children(
            greets &&
              h.div
                .class("hello", welcome === "fading" && "leaves", welcome === "going" && "arrives")
                .children(
                  Flame(h),
                  h.h1(introduces ? "Hi, I'm Lumkin." : greeting(clock)),
                  h.p(
                    introduces
                      ? "Connect a provider below, and we can get started."
                      : "Tell me what's on your plate, or ask me anything.",
                  ),
                ),
            on,
            didntLoad && EarlierFailed(h),
            groups.length === 0 && modelCard,
            groups.map((group) =>
              h.div
                .key(group.key)
                .class("exchange")
                .children(
                  group.items.flatMap((item, index) => [
                    item.key === ruled && h.div.key("new-rule").class("new-rule").children("New"),
                    drawn(item, group.items[index - 1], group.items[index + 1]),
                  ]),
                  group === last && modelCard !== false && aside("model").children(modelCard),
                ),
            ),
          ),
      ),
      Composer(
        h,
        draft,
        attached,
        h.props.enterSends,
        notice,
        atLatest,
        working && draft.trim() === "" && attached.length === 0,
        offline,
        closed,
        h.props.thread === "main" ? "Write to Lumkin" : "Reply in thread",
        onComposer,
        model === undefined && telegram === null && asks.length === 0
          ? undefined
          : h.div.class("disconnections").children(
              at !== null &&
                PinnedAsks(h, {
                  asks,
                  expanded: expandedAsk,
                  toggle: (key) => ThreadViewMessage.ToggledAsk({ key }),
                  openDrawer: (ask) => ThreadViewMessage.OpenedDrawer({ ask }),
                  thread: at,
                  origin: h.props.origin,
                }),
              model !== undefined &&
                ModelDisconnected(h, {
                  key: `model-disconnected-${model.provider}`,
                  props: {
                    provider: model.provider,
                    others: (connections ?? []).flatMap((each) =>
                      each.kind === "model" && each.provider !== model.provider
                        ? [each.provider]
                        : [],
                    ),
                  },
                  onEmit: {
                    Reconnecting: () =>
                      ThreadViewMessage.RequestedReconnect({ connection: model.provider }),
                  },
                }),
              telegram !== null &&
                TelegramDisconnected(h, {
                  username: telegram,
                  reconnecting: reconnectingTelegram !== null,
                  reconnect: ThreadViewMessage.RequestedTelegramReconnect({ username: telegram }),
                  cancel: ThreadViewMessage.CancelledTelegramReconnect(),
                }),
            ),
      ),
      dropping && h.div.class("drop").children(h.p("Drop files to attach them")),
      drawer !== null &&
        at !== null &&
        SetupDrawer(h, {
          ask: drawer.ask,
          open: drawer.open && asks.some(({ toolCallId }) => toolCallId === drawer.ask.toolCallId),
          close: ThreadViewMessage.ClosedDrawer(),
          thread: at,
          origin: h.props.origin,
        }),
    );
  },
});
