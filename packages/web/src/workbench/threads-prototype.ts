import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Flame } from "#components/flame.ts";

const ThreadId = Schema.Literals(["flights", "ryokans", "plan"]);
type ThreadId = typeof ThreadId.Type;

const PerThread = Schema.Struct({
  flights: Schema.Number,
  ryokans: Schema.Number,
  plan: Schema.Number,
});

const ThreadsPrototypeMessage = UiSchema.TaggedEnum({
  OpenedThread: { id: ThreadId },
  ClosedThread: {},
  StartedThread: {},
  ClosedSheet: {},
  Typed: { text: Schema.String },
  Sent: {},
});

const Msg = ThreadsPrototypeMessage;
type H = Html.H<typeof ThreadsPrototypeMessage.Type>;

const ThreadsPrototypeModel = Schema.Struct({
  open: Schema.NullOr(ThreadId),
  last: Schema.NullOr(ThreadId),
  upTo: PerThread,
  seen: PerThread,
  working: Schema.Array(ThreadId),
  divider: Schema.NullOr(Schema.Number),
  mainLater: Schema.Literals(["none", "working", "answered"]),
  mainSeen: Schema.Boolean,
  mainDivider: Schema.Boolean,
  hovered: Schema.Boolean,
  sheet: Schema.Boolean,
  draft: Schema.String,
  sent: Schema.Array(Schema.String),
});
type Model = typeof ThreadsPrototypeModel.Type;

type Said = ReadonlyArray<string | ReadonlyArray<string>>;
type Entry =
  | { readonly kind: "day"; readonly text: string }
  | {
      readonly kind: "you";
      readonly text: string;
      readonly time: string;
      readonly thread?: ThreadId;
    }
  | { readonly kind: "steps"; readonly text: string }
  | {
      readonly kind: "said";
      readonly said: Said;
      readonly steps?: string;
      readonly thread?: ThreadId;
    }
  | { readonly kind: "pending" };

const main: ReadonlyArray<Entry> = [
  { kind: "day", text: "Today" },
  {
    kind: "you",
    time: "8:02",
    text: "We're going to Kyoto on the 12th for three nights. Can you help plan it?",
  },
  {
    kind: "said",
    steps: "Used your calendar",
    thread: "plan",
    said: [
      "You're free from Saturday 12 to Tuesday 15 December, apart from a call on Monday at 9:00.",
      "Where would you like to start: getting there, where to stay, or what to do?",
    ],
  },
  { kind: "you", time: "8:14", text: "how far is Kyoto from Itami airport?" },
  { kind: "you", time: "8:14", text: "find me flights for the 12th", thread: "flights" },
  { kind: "you", time: "8:14", text: "also look at ryokans near Gion", thread: "ryokans" },
  {
    kind: "said",
    said: [
      "About 50 minutes on the airport limousine bus to Kyoto Station, or a little over an hour by train with one change.",
    ],
  },
];

const weatherAsked: Entry = {
  kind: "you",
  time: "8:21",
  text: "what's the weather like that week?",
};
const weatherAnswered: Entry = {
  kind: "said",
  said: [
    "Mostly dry and cold: highs around 10°, lows near 2°. Sunday may bring light rain in the afternoon.",
  ],
};

interface Thread {
  readonly parent: Entry;
  readonly script: ReadonlyArray<Entry>;
}

const threads: Record<ThreadId, Thread> = {
  flights: {
    parent: main[4]!,
    script: [
      { kind: "steps", text: "Searched for flights, used your calendar" },
      {
        kind: "said",
        said: [
          "Two nonstops from Haneda to Itami on Saturday the 12th fit your morning:",
          ["ANA 15 · 9:00 → 10:10 · ¥18,400", "JAL 107 · 10:00 → 11:10 · ¥17,900"],
          "The 9:00 gets you to Kyoto by lunch. Shall I book it?",
        ],
      },
      { kind: "you", time: "8:19", text: "the 9:00 one, window seat please" },
      { kind: "steps", text: "Booked a flight, checked your email" },
      {
        kind: "said",
        said: ["Booked ANA 15 on the 12th, seat 12A. The confirmation is in your email."],
      },
    ],
  },
  ryokans: {
    parent: main[5]!,
    script: [
      { kind: "steps", text: "Searched the web, fetched 3 pages" },
      {
        kind: "said",
        said: [
          "Three have rooms free from the 12th to the 15th, all a short walk from Hanami-kōji:",
          [
            "Yasaka Inn · ¥42,000 a night with breakfast, private bath",
            "Ryokan Shirakawa · ¥36,000, quieter, by the canal",
            "Gion Hanare · ¥55,000, two meals included",
          ],
          "Shirakawa is the quietest. Shall I check it for two?",
        ],
      },
    ],
  },
  plan: {
    parent: main[2]!,
    script: [
      { kind: "you", time: "8:05", text: "what to do, mostly. we like gardens and quiet places" },
      { kind: "steps", text: "Searched the web" },
      {
        kind: "said",
        said: [
          "Then early mornings, before the crowds: Ōhara and Sanzen-in on Sunday, the moss at Gio-ji, and the Philosopher's Path on Monday after your call.",
        ],
      },
    ],
  },
};

const icon = (h: H, cls: string, d: string) =>
  h.svg
    .class(cls)
    .attrs({ viewBox: "0 0 12 12", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d,
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.4",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

const ReplyIcon = (h: H) => icon(h, "reply-icon", "M4.5 3 1.5 6l3 3M1.5 6H7a3 3 0 0 1 3 3v.5");

const Chevron = (h: H) => icon(h, "chevron", "M4.5 2.5 8 6l-3.5 3.5");

const isReply = (entry: Entry) => entry.kind === "you" || entry.kind === "said";

const shown = (id: ThreadId, model: Model) => threads[id].script.slice(0, model.upTo[id]);

const replies = (id: ThreadId, model: Model) =>
  shown(id, model).filter(isReply).length + (model.open === id ? model.sent.length : 0);

const preview = (id: ThreadId, model: Model) => {
  const last = shown(id, model).findLast((entry) => entry.kind === "said");
  const text =
    last?.kind === "said" ? last.said.findLast((block) => typeof block === "string") : undefined;
  return typeof text === "string" ? text : null;
};

const countWords = (count: number) => `${count} ${count === 1 ? "reply" : "replies"}`;

/**
 * Under a message that has a thread: the arrow, or a dot when something's new; how many replies; and
 * the last one's start, or that Lumkin is replying.
 */
const ThreadLine = (h: H, id: ThreadId, model: Model) => {
  const working = model.working.includes(id);
  const count = replies(id, model);
  const unread = model.open !== id && count > model.seen[id];
  const last = preview(id, model);

  if (count === 0 && !working && model.open !== id) {
    return false;
  }

  return h.button
    .class("thread-line", unread && "unread", model.open === id && "current")
    .attrs({
      type: "button",
      title: working ? "Lumkin is replying in this thread" : "Open the thread",
    })
    .on("click", Msg.OpenedThread({ id }))
    .children(
      unread ? h.span.class("dot").attr("aria-label", "New replies") : ReplyIcon(h),
      count > 0
        ? h.span.class("count").children(countWords(count))
        : !working && h.span.class("count").children("Reply in thread"),
      working
        ? h.span.class("preview").children("Replying…")
        : last !== null && h.span.class("preview").children(last),
    );
};

const SaidBody = (h: H, said: Said) =>
  said.map((block) =>
    typeof block === "string" ? h.p(block) : h.ul.children(block.map((item) => h.li(item))),
  );

const Steps = (h: H, text: string) =>
  h.div
    .class("tool", "steps", "opens")
    .children(
      h.button
        .class("tool-head")
        .attr("type", "button")
        .children(h.span.class("label").children(text), Chevron(h)),
    );

const NewRule = (h: H) => h.div.class("new-rule").children("New");

const Entry = (h: H, entry: Entry, model: Model, inThread: boolean) => {
  switch (entry.kind) {
    case "day":
      return h.div.class("day").children(entry.text);
    case "you":
      return h.div
        .class("you")
        .children(
          h.div.class("bubble", "paper").children(h.time.children(entry.time), entry.text),
          !inThread && entry.thread !== undefined && ThreadLine(h, entry.thread, model),
        );
    case "steps":
      return Steps(h, entry.text);
    case "said": {
      const thread = inThread ? undefined : entry.thread;
      const line = thread !== undefined && ThreadLine(h, thread, model);
      const startable = !inThread && thread === "plan" && line === false;

      return h.div
        .class(
          "said-wrap",
          startable && "startable",
          startable && model.hovered && "hovered",
          startable && model.sheet && "pressed",
        )
        .children(
          entry.steps !== undefined && Steps(h, entry.steps),
          h.div.class("said").children(
            h.div.children(SaidBody(h, entry.said)),
            thread !== undefined &&
              h.button
                .class("tap-to-open")
                .attrs({ type: "button", tabindex: "-1", "aria-hidden": "true" })
                .on("click", Msg.OpenedThread({ id: thread })),
          ),
          startable &&
            h.button
              .class("reply-action")
              .attr("type", "button")
              .on("click", Msg.StartedThread())
              .children(ReplyIcon(h), h.span.class("count").children("Reply in thread")),
          line,
        );
    }
    case "pending":
      return h.div.class("pending").children(Flame(h), h.span("Thinking"));
  }
};

/** The message box, as the page has it, with what it says when empty. */
const Composer = (h: H, placeholder: string, draft: string) =>
  h.div.class("dock").children(
    h.form
      .class("composer", "paper")
      .on("submit", Msg.Sent())
      .children(
        h.label
          .class("button", "quiet", "attach")
          .attr("title", "Attach files")
          .children(icon(h, "plus", "M6 2.5v7M2.5 6h7")),
        h.div
          .class("grows")
          .attr("data-text", `${draft} `)
          .children(
            h.textarea
              .attrs({ rows: "1", placeholder, "aria-label": placeholder, autocomplete: "off" })
              .value(draft)
              .on("input", ({ value }) => Msg.Typed({ text: value })),
          ),
        h.button
          .class("button", "primary", "send")
          .attrs({ type: "submit", "aria-label": "Send" })
          .disabled(draft.trim() === "")
          .children(icon(h, "up", "M6 9.5v-7M3 5.5 6 2.5l3 3")),
      ),
  );

const MainView = (h: H, model: Model) => {
  const later =
    model.mainLater === "working"
      ? [weatherAsked, { kind: "pending" as const }]
      : model.mainLater === "answered"
        ? [weatherAsked, ...(model.mainDivider ? [null] : []), weatherAnswered]
        : [];

  return h.div
    .class("thread", "main-view", model.mainLater === "working" && "working")
    .children(
      h.main
        .class("scroller")
        .children(
          h.div
            .class("column")
            .children(
              [...main, ...later].map((entry) =>
                entry === null ? NewRule(h) : Entry(h, entry, model, false),
              ),
            ),
        ),
      Composer(h, "Write to Lumkin", model.open === null ? model.draft : ""),
    );
};

/** A thread's entries, with "New" before the first reply that came while it was away. */
const threadEntries = (h: H, id: ThreadId, model: Model) => {
  const entries = [
    ...shown(id, model),
    ...model.sent.map((text): Entry => ({ kind: "you", time: "8:30", text })),
    ...(model.working.includes(id) ? [{ kind: "pending" as const }] : []),
  ];
  let seen = 0;
  let ruled = false;

  return entries.flatMap((entry) => {
    const rule = !ruled && model.divider !== null && seen === model.divider && entry.kind !== "you";
    ruled ||= rule;
    seen += isReply(entry) ? 1 : 0;
    return rule ? [NewRule(h), Entry(h, entry, model, true)] : [Entry(h, entry, model, true)];
  });
};

const ThreadView = (h: H, id: ThreadId, model: Model) => {
  const count = replies(id, model);
  const mainUnread = model.mainLater === "answered" && !model.mainSeen;

  return h.div.class("thread", "thread-view", model.working.includes(id) && "working").children(
    h.header.class("thread-bar").children(
      h.button
        .class("button", "quiet", "back")
        .attrs({ type: "button", "aria-label": "Back to the main thread" })
        .on("click", Msg.ClosedThread())
        .children(
          icon(h, "back-icon", "M7.5 2.5 4 6l3.5 3.5"),
          mainUnread && h.span.class("dot").attr("aria-label", "New in the main thread"),
        ),
      h.h2("Thread"),
      h.button
        .class("button", "quiet", "close")
        .attrs({ type: "button", "aria-label": "Close the thread" })
        .on("click", Msg.ClosedThread())
        .children(icon(h, "close-icon", "M3 3l6 6M9 3 3 9")),
    ),
    h.main
      .class("scroller")
      .children(
        h.div
          .class("column")
          .children(
            Entry(h, threads[id].parent, model, true),
            count > 0 && h.div.class("replies-rule").children(countWords(count)),
            threadEntries(h, id, model),
          ),
      ),
    Composer(h, "Reply in thread", model.draft),
  );
};

/** On a phone, holding one of Lumkin's replies: what can be done with it. */
const Sheet = (h: H) =>
  h.div.class("sheet-layer").children(
    h.div.class("sheet-backdrop").on("click", Msg.ClosedSheet()),
    h.div
      .class("sheet", "paper")
      .attr("role", "menu")
      .children(
        h.button
          .attrs({ type: "button", role: "menuitem" })
          .on("click", Msg.StartedThread())
          .children(ReplyIcon(h), "Reply in thread"),
        h.button
          .attrs({ type: "button", role: "menuitem" })
          .on("click", Msg.ClosedSheet())
          .children(icon(h, "copy-icon", "M4 4h5.5v5.5H4zM2.5 8V2.5H8"), "Copy text"),
        h.button
          .class("cancel")
          .attrs({ type: "button", role: "menuitem" })
          .on("click", Msg.ClosedSheet())
          .children("Cancel"),
      ),
  );

export const initialModel: Model = {
  open: null,
  last: null,
  upTo: { flights: 2, ryokans: 2, plan: 0 },
  seen: { flights: 1, ryokans: 1, plan: 0 },
  working: [],
  divider: null,
  mainLater: "none",
  mainSeen: true,
  mainDivider: false,
  hovered: false,
  sheet: false,
  draft: "",
  sent: [],
};

const opened = (model: Model, id: ThreadId): Model => {
  const count = replies(id, { ...model, open: null });

  return {
    ...model,
    open: id,
    last: id,
    sent: [],
    draft: "",
    hovered: false,
    sheet: false,
    divider: model.seen[id] < count ? model.seen[id] : null,
    seen: { ...model.seen, [id]: count },
  };
};

/**
 * Threads off messages in the main thread, as Slack has them: a prototype with made-up data. A thread
 * stays drawn once closed, so it can slide away.
 */
export const ThreadsPrototype = Html.component({
  name: "ThreadsPrototype",
  model: ThreadsPrototypeModel,
  message: ThreadsPrototypeMessage,
}).make({
  init: () => initialModel,
  update: {
    OpenedThread: ($, { id }) => opened($.model, id),
    StartedThread: ($) => opened($.model, "plan"),
    ClosedThread: ($) =>
      $.evolve({
        open: null,
        last: $.model.open,
        draft: "",
        mainDivider: $.model.mainLater === "answered" && !$.model.mainSeen,
        mainSeen: true,
      }),
    ClosedSheet: ($) => $.evolve({ sheet: false }),
    Typed: ($, { text }) => $.evolve({ draft: text }),
    Sent: ($) => {
      const open = $.model.open;
      const text = $.model.draft.trim();

      return open === null || text === ""
        ? $.model
        : $.evolve({
            sent: (sent) => [...sent, text],
            seen: (seen) => ({ ...seen, [open]: seen[open] + 1 }),
            working: (working) => [...working.filter((id) => id !== open), open],
            draft: "",
          });
    },
  },
  view: (h, model) => {
    const open = model.open;

    const drawn = open ?? model.last;

    return h.div
      .class(
        "proto",
        open !== null && "has-open",
        open === null && model.last !== null && "has-closed",
      )
      .children(
        MainView(h, model),
        drawn !== null &&
          h.div
            .class("thread-slot")
            .attr("inert", open === null ? "" : undefined)
            .children(
              h.div.class("thread-backdrop").on("click", Msg.ClosedThread()),
              ThreadView(h, drawn, model),
            ),
        model.sheet && Sheet(h),
      );
  },
});
