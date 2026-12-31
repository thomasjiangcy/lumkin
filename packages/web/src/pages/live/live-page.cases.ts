import { Case } from "@effect/ui/testing";
import { Effect, Layer, Stream } from "effect";

import type { Heard } from "./watch-browser.ts";
import { LiveBrowser } from "./watch-browser.ts";
import { LivePageNoDeps } from "./live-page.ts";

const props = { thread: "main" as const, decodes: true };
const address = "https://www.tablebook.example/nonna-rosa";

type Said = readonly [after: number, heard: typeof Heard.Type];

const guests = { x: 956, y: 250 };
const friday = { x: 1064, y: 380 };
const find = { x: 1010, y: 640 };

const drawPage = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d");

  if (context === null) {
    return;
  }
  const box = (colour: string, x: number, y: number, width: number, height: number) => {
    context.fillStyle = colour;
    context.fillRect(x, y, width, height);
  };
  const say = (words: string, x: number, y: number, size: number, colour = "#1d2a26") => {
    context.fillStyle = colour;
    context.font = `600 ${size}px system-ui`;
    context.fillText(words, x, y);
  };

  canvas.width = 1280;
  canvas.height = 900;
  box("#ffffff", 0, 0, 1280, 900);
  say("Tablebook", 48, 46, 24, "#0c6b57");
  box("#e3e8e5", 0, 72, 1280, 1);
  box("#f2c6a0", 48, 112, 690, 420);
  box("#7c3f2e", 108, 200, 570, 250);
  say("Nonna Rosa", 48, 600, 36);
  say("Guests", 800, 190, 17);
  say("January", 800, 320, 17);
  [1, 2, 3, 4].forEach((many, at) => {
    box(many === 2 ? "#0c6b57" : "#eef3f0", 800 + at * 108, 220, 96, 60);
    say(`${many}`, 842 + at * 108, 257, 17, many === 2 ? "#ffffff" : "#1d2a26");
    box("#eef3f0", 800 + at * 108, 350, 96, 60);
    say(`${many + 6}`, 842 + at * 108, 387, 17);
  });
  box("#0c6b57", 800, 612, 420, 56);
  say("Find a table", 958, 646, 17, "#ffffff");
};

const showing = (...said: ReadonlyArray<Said>) =>
  Layer.succeed(LiveBrowser, {
    tell: () => {},
    watch: (_, canvas) =>
      Stream.fromIterable(said).pipe(
        Stream.mapEffect(([after, heard]) =>
          Effect.sleep(after).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (heard.type === "drew") {
                  drawPage(canvas);
                }
                return heard;
              }),
            ),
          ),
        ),
        Stream.concat(Stream.never),
      ),
  });

const at = (doing: "tap" | "open" | null, spot: typeof guests | null = null) =>
  ({ type: "page", address, doing, at: spot, taken: false, canGoBack: false }) as const;
const drew: Said = [0, { type: "drew" }];

export const LivePageCases = Case.make(LivePageNoDeps, {
  opening: { props, layer: showing() },
  "looking-at-it": { props, layer: showing([0, at(null)], drew) },
  tapping: { props, layer: showing([0, at("tap", guests)], drew) },
  working: {
    props,
    layer: showing(
      [0, at("open")],
      drew,
      [1500, at("tap", guests)],
      [2000, at("tap", friday)],
      [2000, at("tap", find)],
      [2000, at(null)],
    ),
  },
  yours: { props, layer: showing([0, { ...at(null), taken: true, canGoBack: true }], drew) },
  "still-open": {
    props,
    layer: showing([0, at("tap", find)], drew, [
      0,
      { type: "working", working: false, needsYou: false },
    ]),
  },
  "long-address": {
    props,
    layer: showing(
      [0, { ...at(null), address: "https://reservations.a-very-long-restaurant-name.example/" }],
      drew,
    ),
  },
  lost: { props, layer: showing([0, at(null)], drew, [0, { type: "lost" }]) },
  closed: { props, layer: showing([0, { type: "closed" }]) },
  "old-browser": { props: { ...props, decodes: false }, layer: showing() },
});
