import { Command, Query, UiSchema } from "@effect/ui";
import { Html, Markdown, MarkdownParser } from "@effect/ui/html";
import { DateTime, Effect, Schedule, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";

import { LumkinApi, Waiting } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

import { dayOf, project, type Item, type ToolWords } from "./conversation.ts";

const Thread = Schema.Struct({
  events: Schema.Array(PlainEvent),
  waiting: Schema.Array(Waiting),
  // False while the page can't reach Lumkin. It still has what it read before.
  connected: Schema.Boolean,
});

/**
 * The main thread, kept up to date: its events, and the messages still waiting. It reads the
 * thread each time `/updates` says to, taking only the events after the last it has.
 */
export class ReadMain extends Query.StreamService<ReadMain>()("conversation/ReadMain", {
  success: Thread,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Stream.suspend(() => {
          let thread: typeof Thread.Type = { events: [], waiting: [], connected: false };
          let read = false;

          const readNew = Effect.suspend(() =>
            lumkin.threads.read({
              params: { id: "main" },
              query: { after: thread.events.at(-1)?.id ?? 0 },
            }),
          ).pipe(
            Effect.map(({ events, waiting }) => {
              read = true;
              thread = { events: [...thread.events, ...events], waiting, connected: true };
              return thread;
            }),
          );

          // Only the main thread can change for now, so any thread that changed is read as main.
          const listening = Stream.unwrap(lumkin.updates.listen()).pipe(
            Stream.filter(
              (update) => update.type === "listening" || update.type === "thread-changed",
            ),
            Stream.mapEffect(() => readNew),
          );

          // Without a read to show, there's nothing to say about the connection either.
          const lost = Effect.sync(() => (thread = { ...thread, connected: false })).pipe(
            Stream.fromEffect,
            Stream.filter(() => read),
          );

          return listening.pipe(
            // The session has ended, so the owner signs in again.
            Stream.catchTag("Unauthorized", () =>
              Stream.fromEffect(Effect.sync(() => location.replace("/sign-in"))).pipe(
                Stream.drain,
                Stream.concat(Stream.never),
              ),
            ),
            // Lost or never reached: say so, wait a moment, and listen again.
            Stream.catchCause(() => Stream.empty),
            Stream.concat(lost),
            Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep("2 seconds")))),
            Stream.forever,
          );
        });
    }),
  );
}

export const ConversationPageMessage = UiSchema.TaggedEnum({
  ClickedTool: { key: Schema.String },
  UpdatedDraft: { text: Schema.String },
  RequestedSend: {},
  SucceededSendMessage: {},
  FailedSendMessage: { text: Schema.String },
});

/** Sends what the owner wrote to the main thread, where it waits for a worker to take it in. */
export class SendMessage extends Command.Service<SendMessage>()("conversation/SendMessage", {
  args: { text: Schema.String },
  success: ConversationPageMessage,
  // One at a time, so messages arrive in the order they were sent.
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ text }) => {
        // The same key on each try, so a message whose answer was lost isn't added twice.
        const key = crypto.randomUUID();

        return lumkin.threads
          .send({
            params: { id: "main" },
            headers: { "idempotency-key": key },
            payload: { content: [{ type: "text", text }] },
          })
          .pipe(
            Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
            Effect.match({
              onSuccess: () => ConversationPageMessage.SucceededSendMessage(),
              onFailure: () => ConversationPageMessage.FailedSendMessage({ text }),
            }),
          );
      };
    }),
  );
}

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

const Arrow = (h: H) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M8 13V3.5M3.5 7.5 8 3l4.5 4.5",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

/** The message box. It grows with what's written in it, up to a few lines. */
const Composer = (h: H, draft: string, enterSends: boolean, notice: string | null) =>
  h.div.class("dock").children(
    notice !== null && h.p.class("notice").attr("role", "alert").children(notice),
    h.form
      .class("composer", "paper")
      .on("submit", ConversationPageMessage.RequestedSend())
      .children(
        // The hidden copy of the text sizes the box, since a textarea doesn't grow by itself.
        h.div
          .class("grows")
          .attr("data-text", `${draft} `)
          .children(
            h.textarea
              .attrs({
                rows: "1",
                placeholder: "Write to Lumkin",
                "aria-label": "Write to Lumkin",
                autocomplete: "off",
              })
              .value(draft)
              .on("input", ({ value }) => ConversationPageMessage.UpdatedDraft({ text: value }))
              .on(
                "keydown",
                ({ key, shift, composing }) =>
                  enterSends && key === "Enter" && !shift && !composing
                    ? ConversationPageMessage.RequestedSend()
                    : undefined,
                { preventDefault: true },
              ),
          ),
        h.button
          .class("button", "primary", "send")
          .attrs({ type: "submit", "aria-label": "Send" })
          .disabled(draft.trim() === "")
          .children(Arrow(h)),
      ),
  );

/** The one conversation with Lumkin, which never ends. */
export const ConversationPage = Html.component({
  name: "ConversationPage",
  props: Schema.Struct({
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
  }),
  message: ConversationPageMessage,
  queries: {
    thread: { query: ReadMain, args: () => ({}) },
  },
}).make({
  init: () => ({ open: [], draft: "", notice: null }),
  update: {
    ClickedTool: ($, { key }) =>
      $.evolve({
        open: (open) => (open.includes(key) ? open.filter((each) => each !== key) : [...open, key]),
      }),
    UpdatedDraft: ($, { text }) => $.evolve({ draft: text }),
    // Lumkin may be working on an earlier one. A message sent meanwhile waits its turn.
    RequestedSend: ($) => {
      const text = $.model.draft.trim();

      return text === ""
        ? $.model
        : $.evolve({ draft: "", notice: null }).run(SendMessage.make({ text }));
    },
    // It shows once a worker has it, or as waiting until then.
    SucceededSendMessage: ($) => $.model,
    // Put back in the box, ahead of anything written since, to send again.
    FailedSendMessage: ($, { text }) =>
      $.evolve({
        draft: (draft) => (draft === "" ? text : `${text}\n\n${draft}`),
        notice: "That didn't send. Check your connection, and try again.",
      }),
  },
  view: (h, { open, draft, notice }) => {
    const thread = h.queries.thread;
    const loaded = AsyncResult.isSuccess(thread);
    const { items, working } = loaded
      ? project(thread.value.events, thread.value.waiting, h.props.timeZone)
      : { items: [], working: false };
    const clock = h.props;
    const offline = loaded && !thread.value.connected;

    return h.div
      .class(
        "conversation",
        working && "working",
        offline && "offline",
        loaded && items.length === 0 && "empty",
      )
      .children(
        h.header.class("top").children(
          h.span
            .class("mark")
            .children(h.span.class("light").attr("aria-hidden", "true"), "lumkin"),
          h.span
            .class("status")
            .attr("role", "status")
            .children(offline && "Reconnecting"),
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
        Composer(h, draft, h.props.enterSends, notice),
      );
  },
});
