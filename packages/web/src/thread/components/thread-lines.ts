import { AlarmClock, Check, ChevronRight, Reply } from "lucide";
import { Mount, type View } from "@effect/ui";
import { Markdown } from "@effect/ui/html";
import { Option } from "effect";

import type { AboutNook, UpcomingEvent } from "@lumkin/api/events.ts";
import type { ModelProvider } from "@lumkin/api/providers.ts";
import { around, gap } from "@lumkin/words/around.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { capital } from "@lumkin/words/capital.ts";
import { failureWords, type Why } from "@lumkin/words/failures.ts";
import { runningStep, summaryOf, type Item, type ThreadOn } from "#domain/thread.ts";
import type { ToolWords } from "#domain/tool-words.ts";
import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { words } from "#words.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { SentFile } from "./attachments.ts";
import { type Clock, dayLabel, eventTime, resetsAt, timeOf } from "./clock.ts";
import { documentOf, plainOf } from "./documents.ts";
import { Counting } from "./follow-latest.ts";
import { LongWords, mayFold } from "./long-words.ts";
import { type H, ThreadViewMessage } from "./thread-view-message.ts";
import { ToolOutput } from "./tool-output.ts";

export const EarlierFailed = (h: H) =>
  h.p
    .key("earlier-failed")
    .class("failed", "earlier-failed")
    .attr("role", "status")
    .children(
      ...around(
        words.sentences({ first: words.threadEarlierFailed, second: gap }),
        h.button
          .class("inline")
          .attr("type", "button")
          .on("click", ThreadViewMessage.NearedEarlier())
          .children(words.buttonsTryAgain),
      ),
    );

export const ThreadLine = (h: H, thread: ThreadOn, current: boolean) => {
  const marked = !current && (thread.unread || thread.asking);
  const doing = thread.asking ? words.cardsWaiting : thread.working && words.threadLumkinReplying;

  return (
    (thread.replies > 0 || thread.working) &&
    h.button
      .key(`thread-${thread.id}`)
      .class("thread-line", "reach", current && "current", marked && "unread")
      .attrs({
        type: "button",
        title: thread.asking
          ? words.threadWaitingHere
          : thread.working
            ? words.threadReplyingHere
            : words.threadOpen,
        "aria-label": [
          thread.unread && !current && words.threadNewReplies,
          thread.replies > 0 && words.threadReplies({ count: thread.replies }),
          doing !== false
            ? doing
            : thread.latest !== null && words.threadLatest({ text: plainOf(thread.latest) }),
        ]
          .filter((part) => part !== false)
          .reduce((first, second) => words.threadThen({ first, second })),
      })
      .on("click", ThreadViewMessage.ClickedThread({ id: thread.id }))
      .children(
        marked ? h.span.class("dot") : Icon(h, Reply).class("reply-icon"),
        thread.replies > 0 &&
          h.span.class("count").children(words.threadReplies({ count: thread.replies })),
        thread.asking
          ? h.span.class("preview").children(words.cardsWaiting)
          : thread.working
            ? h.span.class("preview").children(words.threadReplying)
            : thread.latest !== null && h.span.class("preview").children(plainOf(thread.latest)),
      )
  );
};

type ThreadLineNode = ReturnType<typeof ThreadLine>;

const Words = (h: H, { doing, done, code = "" }: ToolWords, isDone: boolean) =>
  h.span.class("words").children(...around(capital(isDone ? done : doing), h.code(code)));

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

const ReplyButton = (h: H, eventId: string) =>
  h.button
    .class("reply")
    .attrs({ type: "button", title: words.threadReply, "aria-label": words.threadReply })
    .on("click", ThreadViewMessage.ClickedReply({ eventId }))
    .children(Icon(h, Reply).class("reply-icon"));

const Avatar = (h: H, working: boolean) =>
  h.div.class("avatar", working && "working").children(Flame(h));

const lasted = (seconds: number) =>
  seconds < 60
    ? words.timesSeconds({ seconds: String(seconds) })
    : words.timesMinutes({
        minutes: String(Math.floor(seconds / 60)),
        seconds: String(seconds % 60),
      });

type Waited = { readonly key: string; readonly seconds: number } | null;

const ThinkingWords = (h: H, key: string, waited: Waited) => {
  const seconds = waited?.key === key ? waited.seconds : 0;

  return h.span
    .key(key)
    .onMount(Counting().pipe(Mount.map((seconds) => ThreadViewMessage.Waited({ key, seconds }))))
    .children(words.thinkingNow, seconds >= 5 && ` · ${lasted(seconds)}`);
};

export const Thinking = (h: H, key: string, waited: Waited) =>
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

export const StepsLine = (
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
        .class("tool-head", "reach")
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
                    : words.thinkingNow,
            ),
          Icon(h, ChevronRight).class("chevron"),
        ),
      isOpen &&
        h.div
          .class("steps-list")
          .attrs({ role: "group", "aria-label": words.threadSteps })
          .children(item.steps.map((step) => Line(h, step, clock, open, at))),
    );
};

export const Line = (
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
          .children(
            item.time !== null && h.time.children(timeOf(item.time, clock)),
            mayFold(item.text)
              ? LongWords(h, { key: `${item.key}-words`, props: { words: item.text } })
              : item.text,
          );

      return h.div
        .key(item.key)
        .class("you")
        .children(
          item.files.length > 0 &&
            h.div.class("sent-files").children(
              item.files.map((file, index) =>
                SentFile(h, file, {
                  key: `${item.key}-${index}`,
                  clock,
                  waiting: item.waiting === true,
                }),
              ),
            ),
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
            .children(
              h.span.class("label").children(item.heading ?? words.thinkingThought),
              Icon(h, ChevronRight).class("chevron"),
            ),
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
                  item.failed && h.span.class("flag").children(` · ${words.stepStatesFailed}`),
                  stopped && h.span.class("aside").children(` · ${words.stepStatesStopped}`),
                  skipped && h.span.class("aside").children(` · ${words.stepStatesSkipped}`),
                  waiting && h.span.class("aside").children(` · ${words.stepStatesWaiting}`),
                ),
              Icon(h, ChevronRight).class("chevron"),
            ),
          isOpen &&
            at !== null &&
            item.outputIn !== null &&
            (item.thread === null
              ? ToolOutput(h, { key: item.outputIn, props: { thread: at, eventId: item.outputIn } })
              : h.a
                  .class("inline", "to-thread")
                  .attr("href", `/?thread=${item.thread}`)
                  .children(words.nooksWatch)),
        );
    }
    case "connected":
      return h.p
        .key(item.key)
        .class("connected-line")
        .attr("role", "status")
        .children(Icon(h, Check), item.words);
    case "pending":
    case "steps":
    case "files":
    case "sent":
      return null;
    case "failed":
      return h.p
        .key(item.key)
        .class("failed")
        .children(
          ...Failure(h, item.why, clock),
          item.refused !== null &&
            h.button
              .class("inline", "edit")
              .attr("type", "button")
              .on("click", ThreadViewMessage.ClickedEdit({ key: item.key, ...item.refused }))
              .children(words.failuresEdit),
        );
    case "run-failed":
      return h.p
        .key(item.key)
        .class("failed")
        .children(...RunFailure(h, item, clock));
    case "stopped":
      return h.p.key(item.key).class("stopped").children(words.threadStopped);
  }
};

export const NameLine = (h: H, name: string, icon = AlarmClock) =>
  h.div.class("name-line").children(Icon(h, icon), h.span(name));

export const EventLine = (h: H, event: typeof UpcomingEvent.Type, sent: number, clock: Clock) => {
  const when = eventTime(event, sent, clock);

  return h.p
    .class("event-line")
    .children(event.place === "" ? when : words.timesAtPlace({ when, place: event.place }));
};

export const NookLine = (h: H, { id, name, state, error }: typeof AboutNook.Type, clock: Clock) => {
  switch (state) {
    case "asking":
      return false;
    case "published":
      return h.a
        .class("button", "to-nook")
        .attr("href", `/nooks/${id}`)
        .children(words.nooksOpen({ name }));
    case "failed":
      return h.p
        .class("event-line")
        .children(...RunFailure(h, { name, why: error ?? null }, clock));
  }
};

export type Replies = {
  readonly tap: typeof ThreadViewMessage.Type;
  readonly start: string | null;
} | null;

export const Bubble = (
  h: H,
  item: Extract<Item, { kind: "said" | "sent" }>,
  head: ReturnType<typeof StepsLine> | ReturnType<typeof NameLine> | false,
  options: {
    readonly last: boolean;
    readonly working: boolean;
    readonly thread: ThreadLineNode;
    readonly reply: Replies;
    readonly about?: ReturnType<typeof EventLine> | ReturnType<typeof NookLine> | false;
  },
) => {
  const { last, working, thread, reply, about = false } = options;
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
          ).children(head, (item.text !== "" || about === false) && Said(h, item.text), about),
          thread === false && reply?.start != null && ReplyButton(h, reply.start),
          thread,
        ),
    );
};

export const Files = (h: H, item: Extract<Item, { kind: "files" }>, last: boolean, clock: Clock) =>
  h.div
    .key(item.key)
    .class("lumkin", last && "last")
    .children(
      last && Avatar(h, false),
      h.div
        .class("sent-files")
        .children(
          item.files.map((file, index) =>
            SentFile(h, file, { key: `${item.key}-${index}`, clock, waiting: false }),
          ),
        ),
    );

export const StepsBubble = (h: H, item: Steps, last: boolean, line: ReturnType<typeof StepsLine>) =>
  h.div
    .key(item.key)
    .class("lumkin", last && "last")
    .children(
      last && Avatar(h, item.running),
      h.div
        .class("message")
        .children(h.div.class("bubble", "paper", item.running && "doing").children(line)),
    );

export const isBubble = (item: Item | undefined) =>
  item?.kind === "said" ||
  item?.kind === "files" ||
  item?.kind === "pending" ||
  item?.kind === "steps";

const wordsOf = (why: Why | null, clock: Clock) =>
  failureWords(words, why, {
    resets: (time) => words.failuresResets({ when: resetsAt(time, clock) }),
    waits: (time) => words.failuresWaitUntil({ time: timeOf(time, clock) }),
  });

const Reconnect = (h: H, connection: typeof ModelProvider.Type) =>
  h.button
    .class("inline")
    .attr("type", "button")
    .on("click", ThreadViewMessage.RequestedReconnect({ connection }))
    .children(words.failuresReconnect);

const RunFailure = (
  h: H,
  { name, why }: Pick<Extract<Item, { kind: "run-failed" }>, "name" | "why">,
  clock: Clock,
): View.Children<typeof ThreadViewMessage.Type, never> => {
  const failure = wordsOf(why, clock);

  const failed = words.failuresRun({ name });

  return [
    ...(why === null
      ? [failed]
      : around(
          inTurn(words, failed, gap),
          h.span.children(
            ...(failure.reconnect === null
              ? [inTurn(words, failure.said, failure.wait)]
              : around(
                  inTurn(
                    words,
                    failure.said,
                    failure.wait,
                    words.failuresReconnectNow({ reconnect: gap }),
                  ),
                  Reconnect(h, failure.reconnect),
                )),
          ),
        )),
    failure.detail !== null && h.span.class("said-why").children(failure.detail),
  ];
};

const Failure = (h: H, why: Why | null, clock: Clock) => {
  const failure = wordsOf(why, clock);
  const said = (first: string, ...then: View.Children<typeof ThreadViewMessage.Type, never>) =>
    around(inTurn(words, first, gap), h.span.children(...then));

  if (failure.reconnect !== null) {
    return said(
      failure.said,
      ...around(words.failuresReconnectThen({ reconnect: gap }), Reconnect(h, failure.reconnect)),
    );
  }
  return [
    ...said(failure.said, inTurn(words, failure.wait, failure.next)),
    failure.detail !== null && h.span.class("said-why").children(failure.detail),
  ];
};
