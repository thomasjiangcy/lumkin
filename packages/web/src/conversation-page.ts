import { Query, UiSchema } from "@effect/ui";
import { Html, Markdown, MarkdownParser } from "@effect/ui/html";
import { DateTime, Effect, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { LumkinApi, Waiting } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

import { dayOf, project, type Item, type ToolWords } from "./conversation.ts";

const Thread = Schema.Struct({ events: Schema.Array(PlainEvent), waiting: Schema.Array(Waiting) });

/** The main thread as it is now: its events, and the messages still waiting. */
export class ReadMain extends Query.StreamService<ReadMain>()("conversation/ReadMain", {
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      // Tried again until Lumkin answers, since the page has nothing to show before then.
      return () =>
        Stream.fromEffect(
          lumkin.threads
            .read({ params: { id: "main" }, query: {} })
            .pipe(Effect.retry(Schedule.spaced("2 seconds")), Effect.orDie),
        );
    }),
  );
}

export const ConversationPageMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
});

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

type H = Html.H<typeof ConversationPageMessage.Type>;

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

const Words = (h: H, words: ToolWords, done: boolean) =>
  h.span
    .class("words")
    .children(
      done ? words.did : words.doing,
      words.code !== undefined && " ",
      words.code !== undefined && h.code(words.code),
    );

const Said = (h: H, text: string) => {
  const document = documentOf(text);

  return document.blocks.length === 0 ? h.p(text) : Markdown.viewBlocks(h, document);
};

const Line = (h: H, item: Item, clock: Clock, open: ReadonlyArray<string>) => {
  switch (item.kind) {
    case "day":
      return h.div.key(item.key).class("day").children(dayLabel(item.day, clock));
    case "you":
      return h.div
        .key(item.key)
        .class("you", "paper")
        .children(h.time.children(timeOf(item.time, clock)), item.text);
    case "said":
      return h.div.key(item.key).class("said").children(Said(h, item.text));
    case "tool": {
      const done = item.state === "done";
      const isOpen = done && open.includes(item.key);

      return h.div
        .key(item.key)
        .class("tool", done ? "done" : "running", isOpen && "open")
        .children(
          h.button
            .class("tool-head")
            .attrs({ type: "button", "aria-expanded": String(isOpen) })
            .disabled(!done)
            .on("click", ConversationPageMessage.ClickedTool({ key: item.key }))
            .children(
              h.span
                .class("label")
                .children(
                  Words(h, item.words, done),
                  item.failed && h.span.class("flag").children(" · failed"),
                ),
              Chevron(h),
            ),
          isOpen && h.pre.class("tool-output").children(item.output),
        );
    }
    case "pending":
      return h.div
        .key(item.key)
        .class("pending")
        .children(h.span.class("light").attrs({ role: "img", "aria-label": "Lumkin is working" }));
    case "failed":
      return h.p
        .key(item.key)
        .class("failed")
        .children("Lumkin couldn't finish this. ", h.span("Send a message to try again."));
  }
};

/** The one conversation with Lumkin, which never ends. */
export const ConversationPage = Html.component({
  name: "ConversationPage",
  // When and where the page was opened, for the greeting and for naming days.
  props: Schema.Struct({ now: Schema.Number, timeZone: Schema.String }),
  // The tool lines opened to show what each tool gave back.
  model: Schema.Struct({ open: Schema.Array(Schema.String) }),
  message: ConversationPageMessage,
  queries: {
    thread: { query: ReadMain, args: () => ({}) },
  },
}).make({
  init: () => ({ open: [] }),
  update: {
    ClickedTool: ($, { key }) =>
      $.evolve({
        open: (open) => (open.includes(key) ? open.filter((each) => each !== key) : [...open, key]),
      }),
  },
  view: (h, { open }) => {
    const thread = h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const { items, working } = loaded
      ? project(thread.value.events, thread.value.waiting, h.props.timeZone)
      : { items: [], working: false };
    const clock = h.props;

    return h.div
      .class("conversation", working && "working", loaded && items.length === 0 && "empty")
      .children(
        h.header
          .class("top")
          .children(
            h.span
              .class("mark")
              .children(h.span.class("light").attr("aria-hidden", "true"), "lumkin"),
          ),
        h.main.class("scroller").children(
          h.div.class("column").children(
            loaded &&
              items.length === 0 &&
              h.div
                .class("hello")
                .children(
                  h.h1(greeting(clock)),
                  h.p("I'm Lumkin. Tell me what's on your plate, or ask me anything."),
                ),
            items.map((item) => Line(h, item, clock, open)),
          ),
        ),
      );
  },
});
