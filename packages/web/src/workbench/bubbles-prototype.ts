import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schedule, Schema, Stream } from "effect";

import { Flame } from "#components/flame.ts";

const Look = Schema.Literals(["plain", "flame"]);
const Yours = Schema.Literals(["paper", "filled"]);

const BubblesPrototypeMessage = UiSchema.TaggedEnum({
  Picked: { look: Look },
  PickedYours: { yours: Yours },
  PickedSteps: { shown: Schema.Boolean },
  Played: {},
  Ticked: { tick: Schema.Number },
});

const Msg = BubblesPrototypeMessage;
type H = Html.H<typeof BubblesPrototypeMessage.Type>;

const BubblesPrototypeModel = Schema.Struct({
  look: Look,
  yours: Yours,
  showSteps: Schema.Boolean,
  tick: Schema.NullOr(Schema.Number),
  hovered: Schema.NullOr(Schema.Number),
  run: Schema.Number,
});
type Model = typeof BubblesPrototypeModel.Type;

type Said = ReadonlyArray<string | ReadonlyArray<string> | { readonly code: string }>;
type Entry =
  | { readonly kind: "day"; readonly text: string }
  | { readonly kind: "you"; readonly text: string; readonly time: string; readonly thread?: string }
  | {
      readonly kind: "said";
      readonly said: Said;
      readonly steps?: string;
      readonly thread?: string;
    }
  | { readonly kind: "card" }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly text: string };

const conversation: ReadonlyArray<Entry> = [
  { kind: "day", text: "Today" },
  {
    kind: "you",
    time: "8:02",
    text: "We're going to Kyoto on the 12th for three nights. Can you help plan it?",
  },
  {
    kind: "said",
    steps: "Checked your calendar",
    thread: "Pack a light jacket for the evenings",
    said: [
      "You're free from Saturday 12 to Tuesday 15 December, apart from a call on Monday at 9:00.",
      "Where would you like to start: getting there, where to stay, or what to do?",
    ],
  },
  { kind: "you", time: "8:14", text: "how far is Kyoto from Itami airport?" },
  { kind: "you", time: "8:14", text: "and is there a bus?" },
  {
    kind: "said",
    said: ["About 50 minutes by the airport limousine bus, which leaves every 20 minutes or so."],
  },
  {
    kind: "said",
    steps: "Searched the web",
    said: [
      "It stops at Kyoto Station and a few big hotels:",
      ["Kyoto Station Hachijo exit", "Shijo Karasuma", "Hotel Okura Kyoto"],
    ],
  },
  { kind: "you", time: "8:20", text: "can you check trains from Kyoto to Nara on the 13th?" },
  {
    kind: "said",
    steps: "Tried to search the web",
    said: ["I'll need web search for that. Connect it here and I'll carry on."],
  },
  { kind: "card" },
  { kind: "you", time: "8:31", text: "skip it. write the plan out so I can paste it into Notes" },
  {
    kind: "said",
    said: [
      "Here it is:",
      {
        code: "Sat 12  Fly to Itami, bus to Kyoto Station\nSun 13  Fushimi Inari early, Gion at night\nMon 14  Call at 9:00, then Arashiyama\nTue 15  Nishiki Market, fly home",
      },
    ],
  },
  { kind: "you", time: "8:40", text: "book a table at Gion Karyo for the 13th" },
  { kind: "stopped" },
  { kind: "you", time: "8:41", text: "what's the weather on the 12th?" },
  { kind: "failed", text: "Couldn't reach Claude: it's busy right now. Try again in a minute." },
];

const asked = "Find us a ryokan near Gion for those nights.";

const live = ["Searching the web", "Reading 6 pages", "Checking your calendar", "Writing a reply"];

const answer: Said = [
  "Two with rooms for all three nights, both a short walk from Gion:",
  ["Gion Hatanaka, ¥58,000 a night with dinner", "Shiraume, ¥64,000 a night, by the canal"],
  "Want me to hold one? Shiraume asks for a card to keep the room.",
];

const doneAt = live.length;

const Playing = Mount.makeStream("Playing", {}, () =>
  Stream.fromSchedule(Schedule.spaced("1100 millis")).pipe(Stream.map((count) => count + 1)),
);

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

const Body = (h: H, said: Said) =>
  said.map((block) =>
    typeof block === "string"
      ? h.p(block)
      : "code" in block
        ? h.pre.children(h.code.children(block.code))
        : h.ul.children(block.map((item) => h.li(item))),
  );

const ThreadLine = (h: H, preview: string) =>
  h.button
    .class("thread-line")
    .attr("type", "button")
    .children(
      ReplyIcon(h),
      h.span.class("count").children("1 reply"),
      h.span.class("preview").children(preview),
    );

const ReplyButton = (h: H, hovered: boolean, time?: string) =>
  h.button
    .class("reply", hovered && "shown")
    .attrs({
      type: "button",
      title: time === undefined ? "Reply in thread" : `Reply in thread · ${time}`,
      "aria-label": "Reply in thread",
    })
    .children(ReplyIcon(h));

const StepsLine = (h: H, text: string) =>
  h.button.class("steps").attr("type", "button").children(h.span.children(text), Chevron(h));

const Avatar = (h: H, shown: boolean, working: boolean) =>
  h.div.class("avatar", working && "working").children(shown && Flame(h));

const You = (
  h: H,
  entry: { readonly text: string; readonly time: string; readonly thread?: string },
  index: number,
  model: Model,
) =>
  h.div
    .class("you")
    .children(
      h.div
        .class("message")
        .children(
          ReplyButton(h, model.hovered === index, entry.time),
          h.div.class("bubble", model.yours === "filled" ? "filled" : "paper").children(entry.text),
        ),
      entry.thread !== undefined && ThreadLine(h, entry.thread),
    );

const Working = (h: H, text: string, look: Model["look"]) =>
  h.div.class("doing", "working").children(look === "plain" && Flame(h), h.span.children(text));

const Lumkin = (
  h: H,
  model: Model,
  options: {
    readonly key: string;
    readonly doing: string | null;
    readonly steps: string | undefined;
    readonly said: Said;
    readonly last: boolean;
    readonly working: boolean;
    readonly hovered: boolean;
    readonly thread: string | undefined;
  },
) =>
  h.div
    .key(options.key)
    .class("lumkin", model.look, options.last && "last")
    .children(
      model.look === "flame" && Avatar(h, options.last, options.working),
      h.div
        .class("message")
        .children(
          h.div
            .class("bubble", "paper")
            .children(
              options.doing !== null
                ? Working(h, options.doing, model.look)
                : [
                    model.showSteps && options.steps !== undefined && StepsLine(h, options.steps),
                    ...Body(h, options.said),
                  ],
            ),
          !options.working && ReplyButton(h, options.hovered),
        ),
      options.thread !== undefined && ThreadLine(h, options.thread),
    );

const SearchCard = (h: H) =>
  h.div
    .class("ask", "paper")
    .children(
      h.p.class("ask-title").children("Connect web search to look this up"),
      h.p
        .class("ask-facts")
        .children(
          "Lumkin searches with Parallel. Free to start, no card needed. Later, adding a card keeps about 5,000 searches a month free.",
        ),
      h.a.class("button", "ask-open").attr("href", "#").children("Get a key from Parallel"),
      h.input
        .class("ask-key")
        .attrs({ type: "password", placeholder: "Paste your Parallel API key" }),
      h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
      h.div
        .class("ask-actions")
        .children(
          h.button.class("button", "quiet").attr("type", "button").children("Not now"),
          h.button.class("button", "primary").attr("type", "button").children("Connect"),
        ),
    );

/** Lumkin's, but not a bubble: lined up with the bubbles, with no flame beside it. */
const Aside = (
  h: H,
  model: Model,
  entry: Extract<Entry, { readonly kind: "card" | "stopped" | "failed" }>,
) =>
  h.div
    .class("lumkin", "aside", model.look)
    .children(
      model.look === "flame" && Avatar(h, false, false),
      entry.kind === "card"
        ? SearchCard(h)
        : h.p.class(entry.kind).children(entry.kind === "stopped" ? "Stopped." : entry.text),
    );

const Played = (h: H, model: Model) => {
  const tick = model.tick ?? doneAt;
  const working = tick < doneAt;
  const doing = live[tick] ?? null;

  return [
    You(h, { text: asked, time: "8:45" }, 100, model),
    model.tick !== null &&
      working &&
      h.span
        .key(`ticker-${model.run}`)
        .class("ticker")
        .onMount(Playing().pipe(Mount.map((tick) => Msg.Ticked({ tick })))),
    Lumkin(h, model, {
      key: `played-${model.run}`,
      doing,
      steps: "Searched the web, read 6 pages",
      said: answer,
      thread: undefined,
      last: true,
      working,
      hovered: model.hovered === 101,
    }),
  ];
};

const Conversation = (h: H, model: Model) =>
  conversation.map((entry, index) => {
    if (entry.kind === "day") {
      return h.div.class("day").children(entry.text);
    }

    if (entry.kind === "you") {
      return You(h, entry, index, model);
    }

    if (entry.kind === "card" || entry.kind === "stopped" || entry.kind === "failed") {
      return Aside(h, model, entry);
    }

    const next = conversation[index + 1];

    return Lumkin(h, model, {
      key: `said-${index}`,
      doing: null,
      steps: entry.steps,
      said: entry.said,
      last: next?.kind !== "said",
      working: false,
      hovered: model.hovered === index,
      thread: entry.thread,
    });
  });

const Choice = <A extends string>(
  h: H,
  label: string,
  options: ReadonlyArray<readonly [A, string]>,
  picked: A,
  pick: (value: A) => typeof BubblesPrototypeMessage.Type,
) =>
  h.div
    .class("choice")
    .attr("role", "group")
    .attr("aria-label", label)
    .children(
      h.span.class("choice-label").children(label),
      ...options.map(([value, text]) =>
        h.button
          .class(value === picked && "picked")
          .attrs({ type: "button", "aria-pressed": value === picked ? "true" : "false" })
          .on("click", pick(value))
          .children(text),
      ),
    );

export const initialModel: Model = {
  look: "flame",
  yours: "filled",
  showSteps: false,
  tick: null,
  hovered: null,
  run: 0,
};

/** Lumkin's replies in bubbles, as a messaging app has them: a prototype with made-up data. */
export const BubblesPrototype = Html.component({
  name: "BubblesPrototype",
  model: BubblesPrototypeModel,
  message: BubblesPrototypeMessage,
}).make({
  init: () => initialModel,
  update: {
    Picked: ($, { look }) => $.evolve({ look }),
    PickedYours: ($, { yours }) => $.evolve({ yours }),
    PickedSteps: ($, { shown }) => $.evolve({ showSteps: shown }),
    Played: ($) => $.evolve({ tick: 0, run: (run) => run + 1 }),
    Ticked: ($, { tick }) => $.evolve({ tick: Math.min(tick, doneAt) }),
  },
  view: (h, model) =>
    h.div.class("bubbles-proto").children(
      h.div.class("controls").children(
        Choice(
          h,
          "Lumkin",
          [
            ["plain", "A · no avatar"],
            ["flame", "B · flame"],
          ],
          model.look,
          (look) => Msg.Picked({ look }),
        ),
        Choice(
          h,
          "Yours",
          [
            ["paper", "Paper"],
            ["filled", "Filled"],
          ],
          model.yours,
          (yours) => Msg.PickedYours({ yours }),
        ),
        Choice(
          h,
          "Steps",
          [
            ["off", "Hidden"],
            ["on", "Shown"],
          ],
          model.showSteps ? "on" : "off",
          (value) => Msg.PickedSteps({ shown: value === "on" }),
        ),
        h.button
          .class("play")
          .attr("type", "button")
          .on("click", Msg.Played())
          .children("Play the last reply"),
      ),
      h.div
        .class("scroller")
        .children(h.div.class("column").children(...Conversation(h, model), ...Played(h, model))),
    ),
});
