import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Flame, smallFlame } from "#components/flame.ts";

const BrandPageMessage = UiSchema.TaggedEnum({});

type H = Html.H<typeof BrandPageMessage.Type>;

const colours = [
  ["--bg", "The page"],
  ["--surface", "Paper on the page: messages, cards, output"],
  ["--recessed", "Pressed into paper: fields, rows to choose"],
  ["--recessed-2", "A recessed row under the pointer"],
  ["--danger-tint", "A card about something that stopped"],
  ["--flame-tint", "The name on an automation's message"],
  ["--line", "The line between things"],
  ["--ink", "Text"],
  ["--ink-2", "Supporting text"],
  ["--placeholder", "The prompt in an empty field"],
  ["--ink-3", "Small icons, never words"],
  ["--accent", "The one thing to press"],
  ["--accent-2", "Accent under the pointer"],
  ["--on-accent", "What's drawn on the accent"],
  ["--warm", "The one warm colour, for decoration and never for text"],
  ["--danger", "Errors"],
  ["--flame", "The flame, in the logo only"],
  ["--flame-heart", "The flame's heart, in the logo only"],
  ["--flame-eye", "The flame's eyes, in the logo only"],
] as const;

const Wordmark = (h: H) => h.span.class("wordmark").children("lumkı", Flame(h, smallFlame), "n");

const Lockup = (h: H) => h.span.class("lockup").children(Flame(h, smallFlame), "lumkin");

const Mark = (h: H) =>
  h.div
    .class("panel-row")
    .children(
      h.div
        .class("marks")
        .children(
          h.figure.children(Flame(h), h.figcaption.children("The mark")),
          h.figure
            .class("sizes")
            .children(
              Flame(h),
              Flame(h),
              Flame(h),
              Flame(h, smallFlame),
              h.figcaption.children("64 to 16, with eyes from 24 up"),
            ),
        ),
      h.div
        .class("names")
        .children(
          h.figure.children(Wordmark(h), h.figcaption.children("The wordmark, 40px and up")),
          h.figure.children(Lockup(h), h.figcaption.children("Smaller: the flame beside the name")),
        ),
    );

const Colours = (h: H) =>
  h.div
    .class("colours")
    .children(
      colours.map(([name, use]) =>
        h.div
          .class("colour")
          .children(
            h.span.class("swatch").style({ background: `var(${name})` }),
            h.code.children(name),
            h.span.children(use),
          ),
      ),
    );

const texts = [
  ["title", "Good morning."],
  ["title-2", "lumkin"],
  ["lead", "What can I help with?"],
  ["body", "Added under Getting there. The other two headings are still empty."],
  ["label", "Get more web searches"],
  ["small", "Searched the web for ryokans near Gion"],
  ["note", "Today, 8:10"],
] as const;

const Type = (h: H) =>
  h.div
    .class("type")
    .children(
      texts.map(([name, words]) =>
        h.div
          .class("text")
          .children(h.code.children(name), h.span.class("sample", name).children(words)),
      ),
    );

const Spaces = (h: H) =>
  h.div
    .class("spaces")
    .children(
      ["4", "6", "8", "12", "16", "20", "24", "32", "64"].map((name) =>
        h.figure.children(
          h.span.class("space").style({ width: `var(--space-${name})` }),
          h.figcaption.children(name),
        ),
      ),
    );

const Corners = (h: H) =>
  h.div
    .class("corners")
    .children(
      ["small", "control", "card", "bubble", "pill"].map((name) =>
        h.figure.children(
          h.span.class("corner").style({ borderRadius: `var(--corner-${name})` }),
          h.figcaption.children(name),
        ),
      ),
    );

const field = (h: H, rejected: boolean) =>
  h.div
    .class("ask", "paper", rejected && "rejected")
    .children(
      h.p.class("ask-title").children("Connect OpenAI"),
      rejected && h.p.class("ask-flag").children("OpenAI turned that key down."),
      h.input
        .class("ask-key")
        .attrs({ type: "text", placeholder: "sk-…", "aria-label": "API key" }),
      h.div
        .class("ask-actions")
        .children(
          h.button.class("button", "quiet").attr("type", "button").children("Not now"),
          h.button.class("button", "primary").attr("type", "button").children("Connect"),
        ),
    );

const Parts = (h: H) =>
  h.div
    .class("parts")
    .children(
      h.div
        .class("row")
        .children(
          h.button.class("button", "primary").attr("type", "button").children("Primary"),
          h.button.class("button").attr("type", "button").children("Plain"),
          h.button.class("button", "quiet").attr("type", "button").children("Quiet"),
          h.button
            .class("button", "primary")
            .attr("type", "button")
            .disabled(true)
            .children("Connecting…"),
        ),
      field(h, false),
      field(h, true),
      h.div
        .class("thread")
        .children(
          h.div
            .class("you")
            .children(h.div.class("bubble", "filled").children("find me flights for the 12th")),
          h.div
            .class("lumkin", "last")
            .children(
              h.div.class("avatar").children(Flame(h)),
              h.div
                .class("message")
                .children(
                  h.div.class("bubble", "paper").children("Two nonstops fit your morning."),
                ),
            ),
        ),
    );

const Motion = (h: H) =>
  h.div
    .class("motion")
    .children(
      h.figure
        .class("working")
        .children(
          Flame(h),
          h.span.class("lockup").children(Flame(h, smallFlame), "lumkin"),
          h.figcaption.children("sway and glow · while Lumkin works"),
        ),
      h.figure.children(
        h.span.class("rising").children("A reply"),
        h.figcaption.children("rise · what's new comes up into place"),
      ),
      h.p.class("caption").children("Things come up into place once, then stay still."),
    );

const Section = (h: H, title: string, body: (h: H) => ReturnType<typeof Type>) =>
  h.section.children(
    h.h2.children(title),
    h.div
      .class("themes")
      .children(
        h.div.class("theme", "light").children(body(h)),
        h.div.class("theme", "dark").children(body(h)),
      ),
  );

export const BrandPage = Html.component({
  name: "BrandPage",
  model: Schema.Struct({}),
  message: BrandPageMessage,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.main
      .class("brand-page")
      .children(
        h.h1.children("Lumkin"),
        h.p
          .class("lede")
          .children(
            "A little light that's yours. Each part below is the real one, in both themes.",
          ),
        Section(h, "The mark", Mark),
        Section(h, "Colours", Colours),
        Section(h, "Type", Type),
        Section(h, "Space", Spaces),
        Section(h, "Corners", Corners),
        Section(h, "Parts", Parts),
        Section(h, "Motion", Motion),
      ),
});
