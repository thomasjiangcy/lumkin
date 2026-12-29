import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber } from "effect";

import { operatorId } from "#control/members.ts";
import { dataDirectory } from "#data-directory.ts";
import { browserVersion } from "#browser/chrome.ts";
import type { Files } from "#nooks/check.ts";
import { lookAtNook } from "#nooks/looking.ts";
import { addNook } from "#nooks/nooks.ts";
import type { View } from "#nooks/views.ts";
import { guessTimeZone } from "#settings.ts";
import { Looking, withColumn } from "./publishing-things.ts";
import { offer, things } from "./sample-nook.ts";

const newThings = Effect.gen(function* () {
  const ownerId = yield* operatorId;
  const id = yield* addNook({
    ownerId,
    name: "Things",
    identifier: "things",
    about: "Things to do",
    scene: "ticking",
  });

  return { id, ownerId };
});

const lookAt = (
  files: Files,
  views: ReadonlyArray<View>,
  more: { readonly titles?: ReadonlyArray<string>; readonly within?: Duration.Duration } = {},
) =>
  Effect.gen(function* () {
    const { id, ownerId } = yield* newThings;
    const { titles = [], ...limits } = more;

    return yield* lookAtNook(id, ownerId, {
      files,
      offer,
      calls: titles.map((title) => ({ name: "addItem", input: { title } })),
      views,
      ...limits,
    });
  }).pipe(Effect.provide(Looking));

const withPage = (page: string, css = "") => ({ ...things, "page.tsx": page, "page.css": css });

const showing = (body: string, css = "") =>
  withPage(`export default function App() { return <main>${body}</main>; }\n`, css);

const forever = {
  ...withPage(`import { useQuery, useRoute } from "nook";
export default function App() { return useRoute() === "/slow" ? <Slow /> : <main>Fine</main>; }
function Slow() {
  useQuery("forever", { which: 1 });
  useQuery("forever", { which: 2 });
  return <main>Waiting</main>;
}
`),
  "functions.ts": `export const forever = query({
  description: "Never answers",
  input: { type: "object", properties: { which: { type: "integer" } }, required: ["which"] },
}, () => { for (;;) {} });
`,
};

const browsersIn = (folder: string) =>
  Effect.promise(async () => {
    const { stdout } = await promisify(execFile)("ps", ["-axww", "-o", "pid=,ppid=,args="], {
      maxBuffer: 50_000_000,
    });
    const browsers = stdout
      .split("\n")
      .filter((line) => line.includes("--remote-debugging-pipe") && line.includes(folder))
      .map((line) => {
        const [pid, parent, ...args] = line.trim().split(/\s+/);

        return { pid, parent, args: args.join(" ") };
      });
    const pids = new Set(browsers.map(({ pid }) => pid));

    return browsers.filter(({ parent }) => !pids.has(parent)).map(({ args }) => args);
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

it.live("taps what a person would mean by a name", () =>
  Effect.gen(function* () {
    const { problems, seen } = yield* lookAt(
      withPage(`import { useState } from "preact/hooks";
import { Dialog, Row } from "nook";
export default function App() {
  const [said, say] = useState("");
  const [adding, setAdding] = useState(false);
  return (
    <main>
      <ul class="rows">
        <Row title="Bread" note="Two loaves" onOpen={() => say("Opened it")} />
        <Row title="Milk" note="One pint" ticked={said === "Ticked it"} onTick={() => say("Ticked it")} />
      </ul>
      <p>{said}</p>
      <button type="button" onClick={() => setAdding(true)}>Add</button>
      <Dialog open={adding} onClose={() => setAdding(false)} label="Something new">
        <button type="button" onClick={() => { say("Added it"); setAdding(false); }}>Add</button>
      </Dialog>
    </main>
  );
}
`),
      [
        [{ do: "tap", on: "Bread" } as const, { do: "tap", on: "Opened it" } as const],
        [{ do: "tap", on: "Milk" } as const, { do: "tap", on: "Ticked it" } as const],
        [
          { do: "tap", on: "Add" } as const,
          { do: "tap", on: "Add" } as const,
          { do: "tap", on: "Added it" } as const,
        ],
      ].map((steps) => ({ screen: "phone", steps })),
    );

    expect(problems).toEqual([]);
    expect(seen).toMatchObject([
      { errors: [], notDone: undefined },
      { errors: [], notDone: undefined },
      { errors: [], notDone: undefined },
    ]);
  }),
);

it.live("leaves alone what only looks wrong to a ruler", () =>
  Effect.gen(function* () {
    const { seen } = yield* lookAt(
      showing(
        `<p>Read <a href="/items/1">the rest</a> when there's time</p>
        <p class="unseen">Only for a screen reader</p>
        <div class="beside"><div class="strip"><span>Monday</span><span>Tuesday</span></div><b>Week</b></div>
        <div class="card"><div class="panel"></div><p class="light">Light on dark</p></div>
        <label class="choice"><input type="checkbox" />Milk too</label>`,
        `.unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap; }
        .beside { display: flex; width: 12rem; }
        .strip { display: flex; overflow-x: auto; width: 6rem; }
        .strip span { flex: none; width: 6rem; }
        .card { position: relative; padding: 1rem; }
        .panel { --shade: light-dark(#222, #222); position: absolute; inset: 0; background: var(--shade); }
        .light { position: relative; color: white; }
        .choice { display: flex; align-items: center; min-height: 2.75rem; }`,
      ),
      [{ screen: "phone" }],
    );

    expect(seen).toMatchObject([
      {
        measured: { tooSmallToTap: [], hardToRead: [], cutOff: [], onTopOfEachOther: [] },
      },
    ]);
  }),
);

it.live("notices what's easy to miss", () =>
  Effect.gen(function* () {
    const { seen } = yield* lookAt(
      showing(
        `<p class="faded">Faded</p>
        <div class="card"><div class="panel"></div><p class="dark">Dark on dark</p></div>
        <p class="sky">Pale on sky</p>
        <input aria-label="Name" placeholder="Faint hint" />
        <div class="short"><div><p>First line</p><p>Second line</p></div></div>
        <label class="tiny"><input type="checkbox" />Tiny</label>`,
        `.faded { opacity: 0.3; }
        .card { position: relative; padding: 1rem; }
        .panel { --shade: light-dark(#222, #222); position: absolute; inset: 0; background: var(--shade); }
        .dark { --dim: light-dark(#333, #333); position: relative; color: var(--dim); }
        .sky { --top: light-dark(#fff, #fff); --low: light-dark(#def, #def); color: var(--top); background: linear-gradient(var(--top), var(--low)); }
        ::placeholder { color: rgb(0 0 0 / 0.2); }
        .short { height: 2.5rem; overflow: hidden; }
        label.tiny:has(input) { min-height: 0; display: inline-flex; line-height: 1; }
        .tiny input { width: 0.5rem; height: 0.5rem; }`,
      ),
      [{ screen: "phone" }],
    );

    expect(seen).toMatchObject([
      {
        measured: {
          tooSmallToTap: ['"Tiny"'],
          hardToRead: ['"Faded"', '"Dark on dark"', '"Pale on sky"', '"Name"'],
          cutOff: ['"Second line"'],
        },
      },
    ]);
  }),
);

it.live("keeps going when a function never answers or a page takes too much memory", () =>
  Effect.gen(function* () {
    const slow = yield* lookAt(forever, [{ screen: "phone", path: "/slow" }, { screen: "phone" }]);

    expect(slow.problems).toEqual([]);
    expect(slow.seen).toMatchObject([
      { type: "seen", errors: ["forever hadn't answered after 3 seconds."] },
      { type: "seen", errors: [] },
    ]);

    const greedy = yield* lookAt(
      withPage(`import { useEffect } from "preact/hooks";
import { useRoute } from "nook";
const kept: Array<Uint8Array> = [];
export default function App() {
  const greedy = useRoute() === "/greedy";
  useEffect(() => {
    if (!greedy) return;
    for (let taken = 0; taken < 60; taken += 1) {
      kept.push(new Uint8Array(50_000_000).fill(1));
      for (const until = performance.now() + 25; performance.now() < until;);
    }
  }, [greedy]);
  return <main>Hello</main>;
}
`),
      [{ screen: "phone", path: "/greedy" }, { screen: "phone" }],
    );

    expect(greedy.problems).toEqual([]);
    expect(greedy.seen).toMatchObject([
      { type: "unseen", why: "The page used too much memory, so it was stopped." },
      { type: "seen", errors: [] },
    ]);
  }),
);

it.live("shows the owner's time, and only the nook's own pages", () =>
  Effect.gen(function* () {
    yield* guessTimeZone("Pacific/Auckland");
    const { id, ownerId } = yield* newThings;
    const { seen } = yield* lookAtNook(id, ownerId, {
      files: withPage(`export default function App() {
  const { timeZone, locale } = Intl.DateTimeFormat().resolvedOptions();
  throw new Error(\`\${timeZone} \${locale}\`);
}
`),
      offer,
      views: [
        { screen: "phone" },
        { screen: "phone", path: "data:text/html,elsewhere" },
        { screen: "phone", path: "//elsewhere.example" },
      ],
    });

    expect(seen).toMatchObject([
      { errors: ["Pacific/Auckland en-GB"] },
      { type: "unseen", why: expect.stringContaining("A path starts with one /") },
      { type: "unseen", why: expect.stringContaining("A path starts with one /") },
    ]);
  }).pipe(Effect.provide(Looking)),
);

it.live("looks at two drafts of one nook in turn, each with its own data", () =>
  Effect.gen(function* () {
    const { id, ownerId } = yield* newThings;
    const folder = join(yield* dataDirectory, "browsing");
    const draft = (files: Files) =>
      lookAtNook(id, ownerId, {
        files,
        offer,
        calls: [{ name: "addItem", input: { title: "Bread" } }],
        views: [{ screen: "phone", steps: [{ do: "tap", on: "Bread" }] }, { screen: "computer" }],
      });
    const browsers: Array<ReadonlyArray<string>> = [];
    const watching = yield* browsersIn(folder).pipe(
      Effect.tap((found) => Effect.sync(() => browsers.push(found))),
      Effect.andThen(Effect.sleep("50 millis")),
      Effect.forever,
      Effect.forkScoped,
    );
    const looks = yield* Effect.all([draft(withColumn(things, "place")), draft(things)], {
      concurrency: "unbounded",
    });
    yield* Fiber.interrupt(watching);

    for (const { problems, seen } of looks) {
      expect(problems).toEqual([]);
      expect(seen).toMatchObject([
        { type: "seen", errors: [], notDone: undefined },
        { type: "seen", errors: [] },
      ]);
    }
    expect(Math.max(...browsers.map((found) => found.length))).toBe(1);
    expect(browsers.flat().join()).not.toContain("--no-sandbox");
    expect(readdirSync(folder)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(Looking)),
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
