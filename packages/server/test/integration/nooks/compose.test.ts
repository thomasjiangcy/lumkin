import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { chromium } from "playwright-core";

import { composePage } from "#nooks/compose.ts";
import type { Look } from "#nooks/look.ts";

const look: Look = {
  subject: "Herbs",
  signature: "Pots",
  avoid: "Leaves",
  colour: "#2f8b4f",
  paper: "tinted",
  type: "heritage",
  corners: "sharp",
};

const page = `
const { jsx, jsxs } = require("preact/jsx-runtime");
const { Icon, Row } = require("nook");
exports.default = () => jsxs("main", { children: [
  jsx("h1", { children: "Basil </script><b>& </style>" }),
  jsx("ul", { class: "rows", children: jsx(Row, { title: "Mint", onOpen: () => {} }) }),
  jsx(Icon, { name: "sprout", label: "Sprout" }),
  jsx(Icon, { name: \`arrow-\${"left"}\`, label: "Left" }),
] });
`;

const composed = composePage({
  name: "Herbs & <spices>",
  page,
  css: "h1::after{content:'</style>'}",
  look,
  language: "zh-Hans",
});

const alone = (html: string) =>
  Effect.acquireUseRelease(
    Effect.promise(() => chromium.launch()),
    (browser) =>
      Effect.promise(async () => {
        const tab = await browser.newPage();
        const problems: Array<string> = [];
        tab.on("pageerror", ({ message }) => problems.push(message));
        await tab.setContent(html);
        await tab.evaluate("postMessage({ type: 'route', path: '/' }, '*')");
        await tab.getByRole("heading").waitFor();
        await tab.evaluate("document.fonts.ready.then(() => true)");

        return {
          problems,
          title: await tab.title(),
          heading: await tab.getByRole("heading").innerText(),
          fonts: await tab.evaluate(
            "[...document.fonts].map(({ family, status }) => family + ' ' + status)",
          ),
          shapes: await tab
            .locator("svg.icon")
            .evaluateAll((all) => all.map((icon) => icon.childElementCount > 0)),
          sealed: await tab.evaluate(
            () => "RTCPeerConnection" in globalThis || "WebTransport" in globalThis,
          ),
          corner: await tab.evaluate(
            "getComputedStyle(document.querySelector('.rows')).borderRadius",
          ),
        };
      }),
    (browser) => Effect.promise(() => browser.close()),
  );

it.live("makes one file that needs nothing else", () =>
  Effect.gen(function* () {
    const html = yield* composed;

    expect(yield* alone(html)).toEqual({
      problems: [],
      title: "Herbs & <spices>",
      heading: "Basil </script><b>& </style>",
      fonts: ["Young Serif loaded", "Figtree loaded"],
      shapes: [true, true, true],
      sealed: false,
      corner: "4px",
    });
  }),
);

it.live("only carries the fonts and icons it uses, and speaks the person's language", () =>
  Effect.gen(function* () {
    const html = yield* composed;

    expect(html).toContain('<html lang="zh-Hans">');
    expect(html).toContain("撤销");
    expect(html).not.toContain("Nunito");
    expect(html.length).toBeLessThan(110_000);
    expect(html).toContain('"sprout"');
    expect(html).not.toContain('"cat"');
  }),
);

const hero = `
const { jsx, jsxs } = require("preact/jsx-runtime");
const { showUndo } = require("nook");
exports.default = () => jsxs("main", { children: [
  jsxs("div", { class: "hero", children: [
    jsx("h1", { children: "Basil" }),
    jsx("a", { href: "#", children: "A link" }),
    jsx("p", { class: "error", children: "Too dry" }),
    ...["", "primary", "quiet", "danger"].map((kind) =>
      jsx("button", { class: kind, onClick: () => showUndo("Done"), children: kind + " button" }, kind)),
  ] }),
  jsx("input", { placeholder: "Its name" }),
] });
`;

const contrasts = `(() => {
  const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const rgb = (colour) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data];
  };
  const light = (colour) => rgb(colour).slice(0, 3)
    .map((part) => part / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
  const behind = (element) => {
    const { backgroundColor } = getComputedStyle(element);
    return rgb(backgroundColor)[3] === 255 ? backgroundColor : behind(element.parentElement);
  };
  const ratio = (one, other) => {
    const [low, high] = [light(one), light(other)].sort((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  };
  const low = [];
  for (const each of document.querySelectorAll(".hero > *, .undo button, input")) {
    const name = each.className + " " + each.tagName;
    const placeholder = getComputedStyle(each, "::placeholder");
    const text = each.tagName === "INPUT" ? placeholder.color : getComputedStyle(each).color;
    if (ratio(text, behind(each)) < 4.5) low.push(name + " text");
    if (each.tagName === "INPUT" && placeholder.opacity !== "1") low.push(name + " is faded");
    if (each.matches("button, a")) {
      each.focus({ focusVisible: true });
      const ring = getComputedStyle(each).outlineColor;
      if (ratio(ring, behind(each.parentElement)) < 3) low.push(name + " ring");
    }
  }
  return low;
})()`;

it.live("can be read inside a coloured block and on the bar that offers to undo", () =>
  Effect.acquireUseRelease(
    Effect.promise(() => chromium.launch()),
    (browser) =>
      Effect.gen(function* () {
        for (const [colour, paper] of [
          ["#2f8b4f", "bold"],
          ["#e8b400", "bold"],
          ["#3355cc", "tinted"],
          ["#8a8a8a", "plain"],
        ] as const) {
          const html = yield* composePage({
            name: "Herbs",
            page: hero,
            css: "",
            look: { ...look, colour, paper },
            language: "en",
          });

          for (const colorScheme of ["light", "dark"] as const) {
            const low = yield* Effect.promise(async () => {
              const tab = await browser.newPage({ colorScheme, reducedMotion: "reduce" });
              await tab.setContent(html);
              await tab.evaluate("postMessage({ type: 'route', path: '/' }, '*')");
              await tab.getByRole("button", { name: "primary button" }).click();
              await tab.getByText("Done").waitFor();
              await tab.waitForTimeout(250);

              return tab.evaluate(contrasts);
            });

            expect(low, `${colour} ${paper} ${colorScheme}`).toEqual([]);
          }
        }
      }),
    (browser) => Effect.promise(() => browser.close()),
  ),
);
