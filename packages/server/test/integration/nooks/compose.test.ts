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
      shapes: [true, true],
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
