import { Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { Look, Spot } from "@lumkin/api/work.ts";
import { drawingStyles } from "./drawing-styles.ts";

const longestWords = 120;
const left =
  "script, style, link, meta, base, title, iframe, frame, object, embed, template, form[action]";

const scrolled = new Map<string, number>();

const cleaned = (html: string) => {
  const { body } = new DOMParser().parseFromString(html, "text/html");

  body.querySelectorAll(left).forEach((element) => element.remove());
  for (const element of body.querySelectorAll("*")) {
    for (const name of element.getAttributeNames()) {
      if (
        /^on/i.test(name) ||
        /^(?:xlink:)?href$|^(?:src|srcset|action|formaction|ping)$/i.test(name)
      ) {
        element.removeAttribute(name);
      }
    }
  }
  return [...body.childNodes];
};

const wordsOf = (element: Element) => {
  const said = (element instanceof HTMLElement ? element.innerText : (element.textContent ?? ""))
    .replaceAll(/\s+/g, " ")
    .trim();

  return said.length > longestWords ? `${said.slice(0, longestWords - 1)}…` : said;
};

const Args = {
  piece: Schema.String,
  version: Schema.Int,
  look: Look,
  html: Schema.String,
  css: Schema.String,
  changed: Schema.Array(Schema.String),
  picked: Schema.NullOr(Schema.String),
};
type Args = Schema.Struct<typeof Args>["Type"];

const draw = (host: HTMLElement) => {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const own = new CSSStyleSheet();
  const theirs = new CSSStyleSheet();
  const page = host.ownerDocument.createElement("div");
  let shown: Args | null = null;

  own.replaceSync(drawingStyles);
  root.adoptedStyleSheets = [own, theirs];
  root.replaceChildren(page);

  const show = (now: Args) => {
    const isNew = shown?.version !== now.version || shown.html !== now.html;
    const at = shown === null ? (scrolled.get(now.piece) ?? 0) : page.scrollTop;

    page.className = `drawing ${now.look}`;
    if (shown?.css !== now.css) {
      theirs.replaceSync(now.css);
    }
    if (isNew) {
      page.replaceChildren(...cleaned(now.html));
      page.scrollTop = at;
      for (const id of now.changed) {
        page.querySelector(`#${CSS.escape(id)}`)?.setAttribute("data-changed", "");
      }
      if (shown !== null) {
        const first = page.querySelector("[data-changed]");

        first?.scrollIntoView({ block: "nearest" });
      }
    }
    page.querySelector("[data-picked]")?.removeAttribute("data-picked");
    if (now.picked !== null) {
      page.querySelector(`#${CSS.escape(now.picked)}`)?.setAttribute("data-picked", "");
    }
    shown = now;
  };

  return { page, show, piece: () => shown?.piece };
};

export const ShowDrawing = Mount.makeStream(
  "ShowDrawing",
  { args: Args },
  (host: HTMLElement, first, changes) =>
    Stream.callback<typeof Spot.Type>(
      Effect.fnUntraced(function* (queue) {
        const { page, show, piece } = draw(host);
        const pick = (event: MouseEvent) => {
          const pressed = event.target instanceof Element ? event.target : null;
          const part = pressed?.closest("[id]");

          if (pressed?.closest("a, button, label, [type=submit]")) {
            event.preventDefault();
          }
          if (part && !pressed?.closest("input, textarea, select")) {
            Queue.offerUnsafe(queue, { id: part.id.slice(0, 100), words: wordsOf(part) });
          }
        };
        const scroll = () => {
          const id = piece();

          if (id !== undefined) {
            scrolled.set(id, page.scrollTop);
          }
        };
        const stay = (event: Event) => event.preventDefault();

        show(first);
        page.addEventListener("click", pick);
        page.addEventListener("submit", stay);
        page.addEventListener("scroll", scroll, { passive: true });
        yield* Stream.runForEach(changes, (args) => Effect.sync(() => show(args))).pipe(
          Effect.forkScoped,
        );
      }),
    ),
);
