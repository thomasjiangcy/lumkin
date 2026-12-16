import { Command, Component, Mount, UiSchema, type View } from "@effect/ui";
import { Html, HtmlCommand, HtmlSubscription, Markdown, MarkdownParser } from "@effect/ui/html";
import { DateTime, Effect, Option, Queue, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import {
  Ask,
  capabilityWords,
  Connections,
  filesPerMessage,
  LumkinApi,
  maxUploadBytes,
} from "@lumkin/api";
import { File as FilePart } from "@lumkin/api/content.ts";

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
  withConnected,
  withSent,
  type Item,
  type ThreadOn,
  type ToolWords,
  type Why,
} from "#domain/thread.ts";
import { GoogleAsk } from "./google-ask.ts";
import { SearchAsk } from "./search-ask.ts";
import { TelegramAsk } from "./telegram-ask.ts";
import { Flame } from "#components/flame.ts";
import { Check } from "#components/icons.ts";
import { Attached, pictures, SentFile, tooLarge } from "./attachments.ts";
import { canSend, Composer, type ComposerMessages } from "./composer.ts";
import { ModelCard } from "./model-card.ts";
import { SwitchAsk } from "./switch-ask.ts";
import { providerNames } from "#domain/providers.ts";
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
  // Sent as the first message of a thread, which sending it started.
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
  RequestedReconnect: { claude: Schema.Boolean },
  ConnectedSearch: { key: Schema.String, toolCallId: Schema.String },
  ClickedThread: { id: Schema.Int },
  ClickedReply: { eventId: Schema.Int },
  // Read more of the thread, or the tab was shown or hidden, which says so.
  Looked: { visible: Schema.NullOr(Schema.Boolean) },
});

export const ThreadViewEvents = UiSchema.TaggedEnum({
  OpenedThread: { id: Schema.Int },
  // To reply in a thread on a reply of Lumkin's that has none yet.
  OpenedReply: { eventId: Schema.Int },
  // The first message sent here started the thread.
  StartedThread: { id: Schema.Int },
});

// A thread, or the message in main a thread is to start on.
const SendTo = Schema.Union([ThreadId, Schema.Struct({ on: Schema.Int })]);

/**
 * Sends what the owner wrote to a thread, where it waits for a worker to take it in. The first
 * message of a thread starts it on the message in main it's on.
 */
export class SendMessage extends Command.Service<SendMessage>()("thread/SendMessage", {
  // The thread, the key it's shown under on the page, what it says, and the files it has.
  args: {
    thread: SendTo,
    key: Schema.String,
    text: Schema.String,
    files: Schema.Array(FilePart),
  },
  success: ThreadViewMessage,
  // One at a time, so messages arrive in the order they were sent.
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, key: shown, text, files }) => {
        // The same key on each try, so a message whose answer was lost isn't added twice.
        const key = crypto.randomUUID();
        // Starting one that's started already gives the same thread.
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

/**
 * Uploads a file attached to the message being written, saying how much is up as it goes. A
 * picture is shown from the file itself until it's up. Fetch can't tell how much of a body it has
 * sent, so this uses XMLHttpRequest.
 */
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

/** Stops what Lumkin is doing in a thread, at once. Messages still waiting are kept. */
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

/** Tells Lumkin the owner has seen the thread up to an event. Missing one is no matter. */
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

/** Waits a moment while the page says the model is connected. */
export const WaitToWelcome = Command.make("WaitToWelcome", { args: { ms: Schema.Int } }, ({ ms }) =>
  Effect.as(Effect.sleep(ms), ThreadViewMessage.WaitedToWelcome()),
);

// How close to the end still counts as at the latest, in pixels.
const near = 24;
const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

/** The seconds since the line it's on appeared. */
export const Counting = Mount.makeStream("Counting", {}, () =>
  Stream.fromSchedule(Schedule.spaced("1 second")).pipe(Stream.map((count) => count + 1)),
);

/**
 * Keeps the thread at the latest, as a chat does. It opens there, or at the "New" rule when there's
 * more unread than fits, follows what arrives while it's there, and goes there when a message is
 * sent here. A long reply is followed until its start
 * reaches the top, and held there to be read down, unless the owner has read on past it. Whatever
 * arrives rises in. It reports whether the latest is in view, for the button that jumps there.
 */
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
        const distance = () => end() - scroller.scrollTop;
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

        const report = () => {
          const now = distance() < near;
          if (now !== atLatest) {
            atLatest = now;
            Queue.offerUnsafe(queue, now);
          }
        };
        const settle = () => {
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
        const arrived = new MutationObserver(rise);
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

// The column, whose end is the latest.
export const latest = Html.ref("latest", "div");

/** Where and when the page was opened. */
interface Clock {
  readonly now: number;
  readonly timeZone: string;
}

const zoned = (time: number, { timeZone }: Clock) => DateTime.makeZonedUnsafe(time, { timeZone });

const dayLabel = (day: number, clock: Clock) => {
  // A day with a change to or from summer time is an hour shorter or longer.
  const ago = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return ago === 0
    ? "Today"
    : ago === 1
      ? "Yesterday"
      : DateTime.format(zoned(day, clock), { weekday: "long", day: "numeric", month: "long" });
};

const timeOf = (time: number, clock: Clock) =>
  DateTime.format(zoned(time, clock), { hour: "numeric", minute: "2-digit" });

/** When something resets: today, later this week, or further off. */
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

// Each reply is parsed once. Markdown the parser won't take is shown as it was written.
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

/** What was written, without its markdown, on one line and cut short. */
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

/**
 * Under a message with a thread: how many replies, and the latest's start, that Lumkin is replying,
 * or that a card in it waits for the owner.
 */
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
        // Read as one, since the parts sit apart with nothing between them.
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

// A tap on a link or in code is theirs, not the reply's: only the innermost handler gets an event.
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

/** Beside a reply of Lumkin's with no thread, where a pointer can reach it. */
const ReplyButton = (h: H, eventId: number) =>
  h.button
    .class("reply")
    .attrs({ type: "button", title: "Reply in thread", "aria-label": "Reply in thread" })
    .on("click", ThreadViewMessage.ClickedReply({ eventId }))
    .children(ReplyIcon(h));

/** Lumkin's flame, beside the last of its bubbles in a row. It sways while Lumkin works. */
const Avatar = (h: H, working: boolean) =>
  h.div.class("avatar", working && "working").children(Flame(h));

const lasted = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

type Waited = { readonly key: string; readonly seconds: number } | null;

// Counted from when the wait began, so it goes on where it was when the line changes around it.
const ThinkingWords = (h: H, key: string, waited: Waited) => {
  const seconds = waited?.key === key ? waited.seconds : 0;

  return h.span
    .key(key)
    .onMount(Counting().pipe(Mount.map((seconds) => ThreadViewMessage.Waited({ key, seconds }))))
    .children("Thinking", seconds >= 5 && ` · ${lasted(seconds)}`);
};

/** Lumkin's bubble while it waits on the model, and once that's slow, for how long. */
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

/**
 * What Lumkin did for a message, in one line that opens to each step. While the turn runs, the line
 * is the step going on; once it's done, what it did.
 */
const StepsLine = (
  h: H,
  item: Steps,
  clock: Clock,
  open: ReadonlyArray<string>,
  waited: Waited,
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
          .children(item.steps.map((step) => Line(h, step, clock, open))),
    );
};

const Line = (
  h: H,
  item: Item,
  clock: Clock,
  open: ReadonlyArray<string>,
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
    // Opens like a tool line. Under a heading alone, there's nothing more to show.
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
      // Before it's done, there's only the line itself to read in full.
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
                ),
              Chevron(h),
            ),
          isOpen && done && h.pre.class("tool-output").children(item.output),
        );
    }
    case "connected":
      return h.p
        .key(item.key)
        .class("connected-line")
        .attr("role", "status")
        .children(Check(h), `Connected ${capabilityWords[item.capability]}, with Parallel`);
    // Drawn by the page, which holds what's typed into it, and how long Lumkin has been thinking.
    case "ask":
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

/**
 * One of Lumkin's answers in its bubble, under the steps that led to it when they're shown, with the
 * flame beside it when it's the last of Lumkin's bubbles in a row. On a phone, a tap on it opens its
 * thread; on a wide screen, the button beside it starts one.
 */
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

/** What Lumkin did, in a bubble of its own when no answer follows it, as while it works. */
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

const modelName = ({ api, provider }: Why) =>
  api === "claude-code"
    ? "Claude"
    : provider === "openai" || provider === "anthropic"
      ? providerNames[provider]
      : provider;

/** What went wrong, then what the owner can do about it. */
const Failure = (h: H, why: Why | null, clock: Clock) => {
  const tryAgain = "Send a message to try again.";
  const after = (resetAt: number | null, otherwise: string) =>
    resetAt === null
      ? otherwise
      : `It resets ${resetsAt(resetAt, clock)}. Send a message then to carry on.`;
  const said = (first: string, ...then: View.Children<typeof ThreadViewMessage.Type, never>) => [
    `${first} `,
    h.span.children(...then),
  ];

  if (why === null) {
    return said("Lumkin couldn't finish this.", tryAgain);
  }

  const name = modelName(why);
  const plan = why.api === "claude-code";

  switch (why.reason) {
    case "QuotaExhaustedError":
      return plan
        ? said(
            "You've reached your Claude plan's usage limit.",
            after(why.resetAt, "Send a message once it resets to carry on."),
          )
        : said(
            `Your ${name} account is out of credit or over its limit.`,
            after(
              why.resetAt,
              `Check your plan or billing with ${name}, then ${tryAgain.toLowerCase()}`,
            ),
          );
    case "AuthenticationError":
      return said(
        plan
          ? "Claude Code isn't signed in to your Claude plan any more."
          : `${name} didn't accept Lumkin's connection.`,
        h.button
          .class("inline")
          .attr("type", "button")
          .on("click", ThreadViewMessage.RequestedReconnect({ claude: plan }))
          .children(plan ? "Sign in again" : "Connect it again"),
        ", then send a message to carry on.",
      );
    case "RateLimitError":
      return said(
        `${name} has had too many requests.`,
        why.resetAt === null
          ? `Wait a minute, then ${tryAgain.toLowerCase()}`
          : `It asked to wait until ${timeOf(why.resetAt, clock)}. Send a message then to try again.`,
      );
    case "InternalProviderError":
      return said(`${name} had a problem on its side.`, tryAgain);
    case "NetworkError":
      return said(`Lumkin couldn't reach ${name}.`, tryAgain);
    case "TimeoutError":
      return said(`${name} took too long to reply.`, tryAgain);
    case "ContentPolicyError":
      return said(`${name}'s content filter stopped the reply.`, "Try putting it another way.");
    default:
      return [
        ...said(`${name} couldn't answer this.`, tryAgain),
        h.span.class("said-why").children(why.message),
      ];
  }
};

/** Loaded, and no model is connected yet. */
const needsModel = (
  thread: AsyncResult.AsyncResult<{ readonly connections: typeof Connections.Type }, unknown>,
) => AsyncResult.isSuccess(thread) && !thread.value.connections.model.connected;

const onComposer: ComposerMessages<typeof ThreadViewMessage.Type> = {
  typed: (text) => ThreadViewMessage.UpdatedDraft({ text }),
  picked: (files) => ThreadViewMessage.PickedFiles({ files }),
  removed: (key) => ThreadViewMessage.RemovedFile({ key }),
  send: ThreadViewMessage.RequestedSend(),
  stop: ThreadViewMessage.RequestedStop(),
  jump: ThreadViewMessage.ClickedJumpToLatest(),
};

/** A thread with Lumkin: what's been said in it, and the box to say more. */
export const ThreadView = Html.component({
  name: "ThreadView",
  props: Schema.Struct({
    // Nothing for a thread not started yet, which its first message starts.
    thread: Schema.NullOr(ThreadId),
    // The message in main a thread opened from this page is on, so it shows before it's read.
    on: Schema.NullOr(Schema.Int),
    // The thread open beside main, whose line is marked.
    open: Schema.NullOr(Schema.Int),
    // While it's open beside main, which time it's been opened, as each starts its "New" rule
    // afresh. It's read as far as it shows while the tab is in view. Nothing for main.
    showing: Schema.NullOr(Schema.Int),
    // When and where the page was opened, for the greeting and for naming days.
    now: Schema.Number,
    timeZone: Schema.String,
    // Whether Enter sends, as with a keyboard. On a phone, Enter starts a new line.
    enterSends: Schema.Boolean,
  }),
  model: Schema.Struct({
    // The tool lines opened to show what each tool gave back.
    open: Schema.Array(Schema.String),
    draft: Schema.String,
    // What went wrong with the last message sent, until the next is sent.
    notice: Schema.NullOr(Schema.String),
    // How many messages this page has sent, which names the next.
    count: Schema.Int,
    // The messages sent from this page. Sending one goes to the latest.
    sent: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        text: Schema.String,
        files: Schema.Array(FilePart),
        queueId: Schema.NullOr(Schema.Int),
        time: Schema.NullOr(Schema.Number),
      }),
    ),
    // The files attached to the message being written, in the order they were added.
    attached: Schema.Array(Attached),
    // How many files this page has had attached, which names the next.
    attachedCount: Schema.Int,
    // Files are being dragged over the page.
    dropping: Schema.Boolean,
    // Whether the latest is in view.
    atLatest: Schema.Boolean,
    // How long Lumkin has been thinking, on the line that says so.
    waited: Schema.NullOr(Schema.Struct({ key: Schema.String, seconds: Schema.Int })),
    // Asked Lumkin to stop, and not yet heard back.
    stopping: Schema.Boolean,
    // Just connected the model from this page: the card says so, the old words fade, and then the
    // card goes as the greeting arrives. Only on the page: it isn't kept anywhere.
    welcome: Schema.NullOr(Schema.Literals(["connected", "fading", "going"])),
    // Asked to connect the model again after a turn failed, though it's still connected: from the
    // providers, or Claude's plan when its sign-in has lapsed.
    reconnecting: Schema.NullOr(Schema.Literals(["providers", "claude"])),
    // The ask last answered by connecting it here, said where it was. Only on the page.
    connected: Schema.NullOr(
      Schema.Struct({
        key: Schema.String,
        toolCallId: Schema.String,
        capability: Ask.fields.capability,
      }),
    ),
    // Whether the tab is in view.
    visible: Schema.Boolean,
    // The time it was opened that the "New" rule is for, and the last event read before then,
    // with Lumkin's answers after it. Nothing, with none.
    ruleFor: Schema.NullOr(Schema.Int),
    newAfter: Schema.NullOr(Schema.Int),
    // The furthest this page has said it's read.
    marked: Schema.Int,
  }),
  message: ThreadViewMessage,
  events: ThreadViewEvents,
  queries: {
    thread: {
      query: ReadThread,
      args: ({ props }) => (props.thread === null ? undefined : { thread: props.thread }),
      onChange: () => ThreadViewMessage.Looked({ visible: null }),
    },
    // A thread shows the message in main it's on.
    main: {
      query: ReadThread,
      args: ({ props }) => (props.thread === "main" ? undefined : { thread: "main" as const }),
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
    connected: null,
    visible: true,
    ruleFor: null,
    newAfter: null,
    marked: 0,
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
    // Up to the most a message can have. Each starts uploading at once.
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
    // A picture is shown from Lumkin from now on, as it will be once sent.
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
    // Lumkin may be working on an earlier one. A message sent meanwhile waits its turn.
    RequestedSend: ($) => {
      const text = $.model.draft.trim();
      const key = `sent-${$.model.count + 1}`;
      const files = $.model.attached.flatMap(({ hash, name, mediaType, size }) =>
        hash === null ? [] : [{ type: "file" as const, hash, name, mediaType, size }],
      );

      // Shown at once, at the top, before the server has it.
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
    // Taken off the page, and put back in the box, ahead of anything written since.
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
    // Once, however often it's pressed. The thread says when the turn has ended.
    // A thread not started yet has nothing to stop.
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
    // The card stays, to say so, while the thread hears the same.
    ConnectedModel: ($) => $.evolve({ welcome: "connected" }).run(WaitToWelcome.make({ ms: 900 })),
    // The old words fade first, so they never change under the eye.
    WaitedToWelcome: ($) =>
      $.model.welcome === "connected"
        ? $.evolve({ welcome: "fading" }).run(WaitToWelcome.make({ ms: 220 }))
        : $.evolve({ welcome: "going" }),
    Welcomed: ($) => $.evolve({ welcome: null, reconnecting: null }),
    // Claude Code's own sign-in, or the choice of provider, in the card below.
    RequestedReconnect: ($, { claude }) =>
      $.evolve({ reconnecting: claude ? "claude" : "providers" }),
    // Said where the ask was, until the thread catches up.
    ConnectedSearch: ($, { key, toolCallId }) =>
      $.evolve({ connected: { key, toolCallId, capability: "search" } }),
    ClickedThread: ($, { id }) => $.emit(ThreadViewEvents.OpenedThread({ id })),
    // Each time it's opened, the rule goes above what Lumkin said since it was last read.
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
      connected,
      ruleFor,
      newAfter,
    },
  ) => {
    const main = h.queries.main;
    // Until it's read, a thread opened here is its message alone, with main's connections.
    const thread =
      !AsyncResult.isSuccess(h.queries.thread) && h.props.on !== null && AsyncResult.isSuccess(main)
        ? AsyncResult.success({
            ...main.value,
            parentEventId: h.props.on,
            events: [],
            waiting: [],
            asks: [],
            threads: [],
          })
        : h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const parentEventId = loaded ? thread.value.parentEventId : null;
    const parent = AsyncResult.isSuccess(main)
      ? main.value.events.find(({ id }) => id === parentEventId)
      : undefined;
    // A thread carries on from its message's day, so it only says a later one.
    const from = parent === undefined ? undefined : dayOf(parent.createdAt, h.props.timeZone);
    const projected = loaded
      ? project(
          thread.value.events,
          thread.value.waiting,
          h.props.timeZone,
          thread.value.asks,
          from,
        )
      : { items: [], working: false };
    const closed = needsModel(thread);
    // Nothing works on a message that waits for a model, so it isn't shown as thought about.
    const shown = withConnected(
      closed ? projected.items.filter((item) => item.kind !== "pending") : projected.items,
      connected,
    );
    const items = withSent(shown, sent, h.props.now, h.props.timeZone, from);
    // A message on its way to Lumkin counts as work.
    const working = !closed && (projected.working || items.length > shown.length);
    const clock = h.props;
    const offline = loaded && !thread.value.connected;
    const showSteps = !loaded || thread.value.settings["ui.show_steps"];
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
            thread.value.events,
            newAfter,
          )
        : null;
    const last = groups.at(-1);
    const scroller = h.main.class("scroller");
    // Where the cards in it answer: none come before the thread is started.
    const at = h.props.thread;
    const start = reconnecting ?? "providers";
    // Keyed by where it starts, so connecting again starts it there.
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
      ? threadLines(thread.value.events, thread.value.threads, sent)
      : new Map<string, ThreadOn>();
    const threadLine = (key: string) => {
      const on = lines.get(key);
      return on !== undefined && ThreadLine(h, on, on.id === h.props.open);
    };
    // Only main's replies take threads.
    const replyAt =
      loaded && h.props.thread === "main"
        ? replyKeys(thread.value.events)
        : new Map<string, number>();
    const reply = (key: string): Reply => {
      const on = lines.get(key);
      const eventId = replyAt.get(key);
      return eventId === undefined
        ? null
        : on === undefined
          ? { tap: ThreadViewMessage.ClickedReply({ eventId }), start: eventId }
          : { tap: ThreadViewMessage.ClickedThread({ id: on.id }), start: null };
    };
    // Lumkin's cards and how a turn ended aren't bubbles: they're lined up with its bubbles.
    const aside = (key: string) => h.div.key(`aside-${key}`).class("lumkin", "aside");
    const drawn = (item: Item, before: Item | undefined, next: Item | undefined) => {
      switch (item.kind) {
        case "pending":
          return Thinking(h, item.key, waited);
        case "steps":
          return next?.kind === "said"
            ? null
            : StepsBubble(h, item, !isBubble(next), StepsLine(h, item, clock, open, waited));
        case "said": {
          const steps = before?.kind === "steps" ? before : null;

          return Bubble(h, item, steps !== null && StepsLine(h, steps, clock, open, waited), {
            last: !isBubble(next),
            working: steps?.running ?? false,
            thread: threadLine(item.key),
            reply: reply(item.key),
          });
        }
        case "connected":
        case "failed":
        case "stopped":
          return aside(item.key).children(Line(h, item, clock, open));
        default:
          return Line(h, item, clock, open, threadLine(item.key));
      }
    };
    // A thread starts with the message in main it's on, and how many replies follow it.
    const replies = AsyncResult.isSuccess(main)
      ? (main.value.threads.find(({ id }) => id === h.props.thread)?.replies ?? 0)
      : 0;
    const on =
      parentEventId !== null &&
      AsyncResult.isSuccess(main) &&
      h.div
        .key("on")
        .class("on")
        .children(
          parentOf(main.value.events, parentEventId, h.props.timeZone).map((item, index, all) =>
            drawn(item, all[index - 1], all[index + 1]),
          ),
          replies > 0 && h.div.class("replies-rule").children(countWords(replies)),
        );
    // Only main greets, before anything has been said in it. A thread starts on a message.
    const greets = loaded && items.length === 0 && h.props.thread === "main";
    // It says who it is once, before it can do anything. After that, it greets.
    const introduces = welcome === null ? closed : welcome !== "going";

    const page = h.div.class("thread", offline && "offline", greets && "empty");

    // Files can be dropped anywhere on it, once there's a model to send them to.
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
            groups.length === 0 && modelCard,
            // The card goes in the last exchange, under the message it's for.
            groups.map((group) =>
              h.div
                .key(group.key)
                .class("exchange")
                .children(
                  group.items.flatMap((item, index) => [
                    item.key === ruled && h.div.key("new-rule").class("new-rule").children("New"),
                    item.kind === "ask" && at !== null
                      ? aside(item.key).children(
                          item.capability === "model" && item.switching !== null
                            ? SwitchAsk(h, {
                                key: item.key,
                                props: {
                                  id: item.key,
                                  thread: at,
                                  toolCallIds: item.toolCallIds,
                                  to: item.switching,
                                },
                              })
                            : item.capability === "model"
                              ? ModelCard(h, {
                                  key: item.key,
                                  props: {
                                    start: "providers",
                                    welcome: null,
                                    asking: { thread: at, toolCallIds: item.toolCallIds },
                                  },
                                })
                              : item.capability === "google"
                                ? GoogleAsk(h, {
                                    key: item.key,
                                    props: {
                                      id: item.key,
                                      thread: at,
                                      toolCallIds: item.toolCallIds,
                                      clientSaved: item.clientSaved,
                                      adding: item.adding,
                                      account: item.account,
                                      returnAddress: `${location.origin}/connections/google/finish`,
                                    },
                                  })
                                : item.capability === "telegram"
                                  ? TelegramAsk(h, {
                                      key: item.key,
                                      props: {
                                        id: item.key,
                                        thread: at,
                                        toolCallIds: item.toolCallIds,
                                        bot: item.bot,
                                      },
                                    })
                                  : SearchAsk(h, {
                                      key: item.key,
                                      props: {
                                        id: item.key,
                                        thread: at,
                                        toolCallIds: item.toolCallIds,
                                      },
                                      onEmit: {
                                        Connected: () =>
                                          ThreadViewMessage.ConnectedSearch({
                                            key: item.key,
                                            toolCallId: item.toolCallIds[0] ?? "",
                                          }),
                                      },
                                    }),
                        )
                      : drawn(item, group.items[index - 1], group.items[index + 1]),
                  ]),
                  group === last && modelCard,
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
      ),
      dropping && h.div.class("drop").children(h.p("Drop files to attach them")),
    );
  },
});
