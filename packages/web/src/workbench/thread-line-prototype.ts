import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Flame } from "#components/flame.ts";

const ThreadLinePrototypeMessage = UiSchema.TaggedEnum({
  Noop: {},
});

type H = Html.H<typeof ThreadLinePrototypeMessage.Type>;

const ThreadLinePrototypeModel = Schema.Struct({});

type Line = { readonly count: string; readonly preview: string; readonly unread?: boolean };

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

const ThreadLine = (h: H, line: Line) =>
  h.button
    .class("thread-line", line.unread === true && "unread")
    .attrs({ type: "button" })
    .children(
      line.unread === true ? h.span.class("dot") : ReplyIcon(h),
      h.span.class("count").children(line.count),
      h.span.class("preview").children(line.preview),
    );

const You = (h: H, text: string, line: Line | null) =>
  h.div
    .class("you")
    .children(h.div.class("bubble", "filled").children(text), line !== null && ThreadLine(h, line));

const Lumkin = (h: H, text: string, line: Line | null) =>
  h.div
    .class("lumkin", "last")
    .children(
      h.div.class("avatar").children(Flame(h)),
      h.div.class("message").children(h.div.class("bubble", "paper", "said").children(h.p(text))),
      line !== null && ThreadLine(h, line),
    );

const Conversation = (h: H, option: string, title: string, about: string) =>
  h.div.class("option").children(
    h.div.class("label").children(h.strong(title), h.span(about)),
    h.div.class("thread", option).children(
      h.div.class("column").children(
        h.div.class("exchange").children(
          h.div.class("day").children("Today"),
          You(h, "help me plan a weekend in Kyoto in December", {
            count: "1 reply",
            preview: "Here's a draft for a 2-day weekend. It's built around December: cold",
          }),
          You(h, "I want to start running again, can you make me a 4-week plan?", {
            count: "1 reply",
            preview: "Here's a gentle 4-week return-to-running plan, three runs a week",
          }),
          You(h, "what should I get my sister for her 30th? she's into pottery and hiking", {
            count: "1 reply",
            preview: "A few ideas that mix both interests, or lean into one: Pottery",
            unread: true,
          }),
          You(h, "also, is it going to rain tomorrow?", null),
          Lumkin(h, "Light rain in the morning, clearing by noon.", {
            count: "2 replies",
            preview: "Take the umbrella anyway, it's windy",
          }),
          You(h, "thanks!", null),
        ),
      ),
    ),
  );

export const initialModel = {};

export const ThreadLinePrototype = Html.component({
  name: "ThreadLinePrototype",
  model: ThreadLinePrototypeModel,
  message: ThreadLinePrototypeMessage,
}).make({
  init: () => initialModel,
  update: {
    Noop: ($) => $,
  },
  view: (h) =>
    h.div
      .class("thread-line-proto")
      .children(
        Conversation(h, "now", "Now", "the line sits halfway"),
        Conversation(h, "closer", "A · Closer", "tucked under, space after"),
        Conversation(h, "tab", "B · Tab", "hangs off the bubble"),
        Conversation(h, "footer", "C · Footer", "part of the bubble"),
      ),
});
