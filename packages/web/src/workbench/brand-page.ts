import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Flame, smallFlame } from "#components/flame.ts";

const BrandPageMessage = UiSchema.TaggedEnum({});

type H = Html.H<typeof BrandPageMessage.Type>;

const colours = [
  ["--bg", "The page"],
  ["--surface", "Paper on the page: messages, cards, output"],
  ["--line", "The line between things"],
  ["--ink", "Text"],
  ["--ink-2", "Secondary text"],
  ["--ink-3", "Faint text, for placeholders only"],
  ["--accent", "The one thing to press"],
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

const Type = (h: H) =>
  h.div
    .class("type")
    .children(
      h.p.class("title").children("Good morning."),
      h.p.class("caption").children("Instrument Serif · a page's title"),
      h.p
        .class("body")
        .children("Added under Getting there. The other two headings are still empty."),
      h.p.class("caption").children("Instrument Sans · what's read or pressed, 1rem"),
      h.p.class("line").children("Searched the web for ", h.code.children("sf weather today")),
      h.p.class("caption").children("0.875rem for tool lines, with code in the system monospace"),
    );

const Effects = (h: H) =>
  h.div
    .class("effects")
    .children(
      h.button.class("button").attr("type", "button").children("Not now"),
      h.button.class("button", "primary").attr("type", "button").children("Connect"),
      h.div.class("paper").children("Paper"),
      h.p
        .class("caption")
        .children(
          "Flat colour, no gradients. Raised: a light line on top, a dark line under, a small shadow.",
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
        h.span.class("waiting").children("Running ", h.code.children("ls")),
        h.figcaption.children("wait · a line still running"),
      ),
      h.figure.children(
        h.span.class("rising").children("A reply"),
        h.figcaption.children("rise · what's new comes up into place"),
      ),
      h.p.class("caption").children("One easing curve, --ease, for everything."),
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

/** Lumkin's brand on one page, drawn from the same tokens, fonts and logo as the app. */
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
        Section(h, "Effects", Effects),
        Section(h, "Motion", Motion),
      ),
});
