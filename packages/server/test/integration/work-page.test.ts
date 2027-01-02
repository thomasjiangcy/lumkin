import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect } from "effect";
import { chromium } from "playwright-core";

import { calls, startEmulator } from "./emulator.ts";
import { type Home, inDatabase, newHome, type Person, using, whileRunning } from "./home.ts";
import { calling, says } from "./nooks/chatting.ts";

const unsafe = `<h2 id="title" onclick="document.title = 'ran'">Trips</h2>
  <img src="x" onerror="document.title = 'ran'"><script>document.title = "ran"</script>
  <a id="away" href="https://example.com">Away</a><p id="next">Lisbon, <b>in nine days</b></p>`;

const first = (textContains: string, ...reply: ReadonlyArray<unknown>) => ({
  id: textContains,
  match: { textContains, hasToolResult: false },
  reply,
});

const rules = [
  first(
    "losing track of our trips",
    calling("work__note", { name: "Trip list", decided: ["The next trip comes first."] }),
  ),
  first(
    "Show me",
    calling("work__draw", {
      look: "sketch",
      shows: "screen",
      html: unsafe,
      css: "h2 { color: var(--ink); }",
      changed: [],
      did: "Drew the list",
    }),
  ),
  first(
    "Make it bigger",
    calling("work__change", {
      look: "mockup",
      more_css: "#next { font-size: 2rem; }",
      changed: ["next"],
      did: "Made the next trip bigger",
    }),
  ),
  { id: "after", match: { hasToolResult: true }, reply: [says("There you go.")] },
];

const openPage = Effect.fnUntraced(function* (home: Home, person: Person, modelUrl: string) {
  const { ask, cookie } = yield* using(home, person);
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (browser) => Effect.promise(() => browser.close()),
  );
  const at = cookie.indexOf("=");

  yield* ask("/connections/openai", { url: `${modelUrl}/v1`, key: "test", model: "gpt-x" });

  return yield* Effect.promise(async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    await context.addCookies([
      {
        name: cookie.slice(0, at),
        value: cookie.slice(at + 1),
        url: home.url.replace("http:", "https:"),
        secure: true,
      },
    ]);
    return context.newPage();
  });
});

it.live("turns a sentence into a page of notes, a drawing you can point at, and a mockup", () =>
  Effect.gen(function* () {
    const model = yield* startEmulator(rules);
    const { home, people } = yield* newHome;

    yield* whileRunning(
      home,
      Effect.gen(function* () {
        const page = yield* openPage(home, people[0], model.url);

        yield* Effect.promise(async () => {
          const box = page.locator("textarea");
          const say = async (words: string) => {
            await box.fill(words);
            await box.press("Enter");
          };
          const sees = (words: string) => page.getByText(words, { exact: true }).first().waitFor();

          await page.goto(`${home.url}/build`);
          await say("We keep losing track of our trips");
          await page.getByRole("heading", { name: "We keep losing track of our trips" }).waitFor();
          await sees("Trip list");
          await sees("The next trip comes first.");
          await sees("There you go.");

          await say("Show me");
          await sees("Sketch");
          await page.locator(".drawing #title").click();
          await page.locator(".drawing #away").click();
          expect(await page.title()).toBe("Lumkin");
          expect(
            await page.locator(".drawing :is(script, [onclick], [onerror], [href])").count(),
          ).toBe(0);

          await page.locator(".drawing #next").click();
          await sees("About: Lisbon, in nine days");
          await say("Make it bigger");
          await sees("Mockup, not built yet");
          await page.locator(".drawing.mockup #next[data-changed]").waitFor();

          await page.getByRole("button", { name: "Look inside" }).click();
          await page.getByRole("button", { name: "Bring back" }).click();
          await page.locator(".drawing.sketch #next").waitFor();

          await page.reload();
          await sees("Last time: Make it bigger");
          await page.getByRole("link", { name: "All work" }).click();
          await page.getByRole("link", { name: "Trip list" }).waitFor();
        });
        expect(JSON.stringify(yield* calls(model.url))).toContain("Lisbon, in nine days");
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("offers GitHub when it's needed, then the pull request", () =>
  Effect.gen(function* () {
    const model = yield* startEmulator([{ id: "any", reply: [says("It's in your repository.")] }]);
    const { home, people } = yield* newHome;
    const [person] = people;
    const changed = (kind: string, data: unknown) =>
      inDatabase(person, (database) =>
        database
          .prepare(
            `insert into work_changes (thread_id, kind, data, created_at)
             select thread_id, ?, ?, 0 from work_pieces`,
          )
          .run(kind, JSON.stringify(data)),
      );

    yield* whileRunning(
      home,
      Effect.gen(function* () {
        const page = yield* openPage(home, person, model.url);

        yield* Effect.promise(async () => {
          const box = page.locator("textarea");

          await page.goto(`${home.url}/build`);
          await box.fill("Fix the title");
          await box.press("Enter");
          await page.getByText("It's in your repository.").waitFor();
        });
        yield* changed("needs-repository", { repository: "octo/site" });
        yield* Effect.promise(async () => {
          await page.reload();
          const id = new URL(page.url()).pathname.replace("/build/", "");

          expect(
            await page.getByRole("link", { name: "Connect GitHub" }).getAttribute("href"),
          ).toBe(`/work/github/start?piece=${id}`);
        });
        yield* changed("uses-repository", { repository: "octo/site" });
        yield* changed("ran", { command: "npm test", path: null, output: "ok", did: "Ran it" });
        yield* changed("handed-over", { eye: ["The title"], unsure: [], checked: [] });
        yield* changed("prepared", {
          title: "Shorter title",
          description: "It was too long.",
          commit: "a".repeat(40),
        });
        yield* Effect.promise(async () => {
          await page.reload();
          await page.getByText("Shorter title").waitFor();
          expect(await page.getByRole("link", { name: "Connect GitHub" }).count()).toBe(0);
          await page.getByRole("button", { name: "Open pull request" }).click();
          await page.getByText("can't get to octo/site on GitHub any more").waitFor();
        });
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
