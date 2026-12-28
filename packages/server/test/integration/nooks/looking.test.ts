import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer } from "effect";

import { operatorId } from "#control/members.ts";
import { browserVersion, NookBrowser } from "#nooks/browser.ts";
import type { Files } from "#nooks/check.ts";
import { lookAtNook } from "#nooks/looking.ts";
import { addNook } from "#nooks/nooks.ts";
import type { View } from "#nooks/views.ts";
import { Publishing } from "./publishing-things.ts";
import { offer, things } from "./sample-nook.ts";

const Looking = Layer.merge(Publishing, NookBrowser.layerPlaywrights);

const lookAt = (
  files: Files,
  views: ReadonlyArray<View>,
  more: { readonly titles?: ReadonlyArray<string>; readonly within?: Duration.Duration } = {},
) =>
  Effect.gen(function* () {
    const ownerId = yield* operatorId;
    const id = yield* addNook({
      ownerId,
      name: "Things",
      identifier: "things",
      about: "Things to do",
      scene: "ticking",
    });
    const { titles = [], ...limits } = more;

    return yield* lookAtNook(id, ownerId, {
      files,
      offer,
      calls: titles.map((title) => ({ name: "addItem", input: { title } })),
      views,
      ...limits,
    });
  }).pipe(Effect.provide(Looking));

const showing = (body: string, css = "") => ({
  ...things,
  "page.tsx": `export default function App() { return <main>${body}</main>; }\n`,
  "page.css": css,
});

it.live("uses a draft the way a person would, starting from the same data each time", () =>
  Effect.gen(function* () {
    const { problems, seen } = yield* lookAt(
      things,
      [
        {
          screen: "phone",
          steps: [
            { do: "tap", on: "Add" },
            { do: "fill", on: "Name", with: "Eggs" },
            { do: "press", key: "Enter" },
            { do: "tap", on: "Eggs" },
          ],
        },
        { screen: "computer", dark: true, path: "/items/1" },
        { screen: "small-phone", steps: [{ do: "tap", on: "Bread" }, { do: "back" }] },
        { screen: "phone", steps: [{ do: "tap", on: "Eggs" }] },
      ],
      { titles: ["Bread", "Milk"] },
    );
    const [used, dark, back, fresh] = seen.map((each) =>
      each.type === "seen" ? each : expect.fail(each.why),
    );

    expect(problems).toEqual([]);
    expect(used).toMatchObject({ errors: [], notDone: undefined });
    expect(used?.measured.words).toBe(4);
    expect(dark?.measured.words).toBe(4);
    expect(back?.measured.words).toBe(3);
    expect(fresh?.notDone).toContain('nothing on screen is called "Eggs"');
    for (const each of [used, dark, back]) {
      expect(each?.measured).toMatchObject({
        smallestText: 16,
        tooWide: 0,
        tooSmallToTap: [],
        hardToRead: [],
        brokenInTwo: [],
        cutOff: [],
        onTopOfEachOther: [],
      });
    }
    expect(Buffer.from(used?.picture ?? []).toString("latin1", 1, 4)).toBe("PNG");
    expect(used?.picture).not.toEqual(back?.picture);
  }),
);

it.live("finds what's wrong with a page", () =>
  Effect.gen(function* () {
    const { seen } = yield* lookAt(
      showing(
        `<button type="button" class="small">Tiny</button>
        <p class="faint">Pale words</p>
        <p class="see-through">Washed out</p>
        <p class="cut">A long line that has no room to be shown in full anywhere</p>
        <p class="narrow">Unbreakable</p>
        <p>Below</p><p class="over">Above</p>
        <p class="wide">Wide</p>`,
        `.small { min-height: 1.5rem; }
        .faint { color: color-mix(in oklab, var(--ink) 25%, var(--bg)); }
        .see-through { color: rgb(0 0 0 / 0.3); }
        .cut { overflow: hidden; white-space: nowrap; }
        .narrow { width: 3rem; overflow-wrap: anywhere; }
        .over { margin-top: -3.25rem; }
        .wide { width: 60rem; }`,
      ),
      [{ screen: "phone" }],
    );

    expect(seen).toMatchObject([
      {
        measured: {
          tooSmallToTap: ['"Tiny"'],
          hardToRead: ['"Pale words"', '"Washed out"'],
          cutOff: ['"A long line that has no room t"'],
          brokenInTwo: ["Unbreakable"],
          onTopOfEachOther: ['"Below" and "Above"'],
        },
      },
    ]);
    expect(seen[0]?.type === "seen" && seen[0].measured.tooWide).toBeGreaterThan(500);
  }),
);

it.live("reports what breaks, and stops a page that never settles", () =>
  Effect.gen(function* () {
    const { seen } = yield* lookAt(
      {
        ...things,
        "page.tsx": `import { call, useRoute } from "nook";
export default function App() {
  const path = useRoute();
  if (path === "/busy") for (;;) {}
  if (path === "/broken") throw new Error("Oh no");
  return <main><button type="button" onClick={() => call("setDone", { id: 9, done: true })}>Go</button></main>;
}
`,
      },
      [
        { screen: "phone", path: "/busy" },
        { screen: "phone", path: "/broken" },
        { screen: "phone", steps: [{ do: "tap", on: "Go" }] },
      ],
      { within: Duration.seconds(3) },
    );

    expect(seen).toMatchObject([
      { type: "unseen", why: expect.stringContaining("still busy after 3 seconds") },
      { type: "seen", errors: ["Oh no"] },
      {
        type: "seen",
        errors: ["setDone refused: That item is gone"],
      },
    ]);
  }),
);

it("downloads the browser that this Playwright was made for", () => {
  const playwright = dirname(
    createRequire(import.meta.url).resolve("playwright-core/package.json"),
  );
  const { browsers }: { browsers: ReadonlyArray<{ name: string; browserVersion: string }> } =
    JSON.parse(readFileSync(join(playwright, "browsers.json"), "utf8"));

  expect(browsers.find(({ name }) => name === "chromium-headless-shell")?.browserVersion).toBe(
    browserVersion,
  );
});
