import { createRequire } from "node:module";
import { join } from "node:path";
import * as sea from "node:sea";

import { Duration, Effect, ManagedRuntime } from "effect";
import type * as Playwright from "playwright-core";

import type { Measured } from "@lumkin/nook/measured.ts";
import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { unpacked } from "#unpacked.ts";
import type { Call } from "./calling.ts";
import { copy } from "./copying.ts";
import { children, familyMemory } from "./family-memory.ts";
import type { NookFunction } from "./functions.ts";
import { NookProcesses } from "./processes.ts";
import { Refused } from "./refused.ts";
import { sealed } from "./sealed.ts";
import { screens, type Step, type View } from "./views.ts";

export type Start = {
  readonly runtime: string;
  readonly executable: string | undefined;
  readonly folder: string;
  readonly data: string;
  readonly page: string;
  readonly preview: string;
  readonly measure: string;
  readonly functions: ReadonlyArray<NookFunction>;
  readonly timeZone: string;
  readonly locale: string;
  readonly asking: Pick<Call, "program" | "caller" | "today">;
};

export type Ask = { readonly view: View; readonly within: number };

export type Seen = {
  readonly type: "seen";
  readonly picture: Uint8Array;
  readonly measured: Measured;
  readonly errors: ReadonlyArray<string>;
  readonly notDone: string | undefined;
};

export type Answer = Seen | { readonly type: "unseen"; readonly why: string };

const mostMemory = 512_000_000;
const mostBrowserMemory = 1_000_000_000;
const betweenMeasuring = Duration.millis(250);
const longestStep = 1500;
const longestSettling = 3000;
const longestError = 300;
const mostErrors = 5;

const origin = "https://nook.invalid";
const sealedPath = "/sealed-page";
const roles = ["button", "checkbox", "radio", "link", "tab", "option"] as const;

const outer = (preview: string) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0; }</style>
</head>
<body>
<iframe src="${sealedPath}" sandbox="allow-scripts allow-forms"></iframe>
<script>${preview}</script>
</body>
</html>`;

const load = async (runtime: string): Promise<typeof Playwright> =>
  sea.isSea()
    ? createRequire(join(await unpacked(runtime, "playwright"), "package.json"))(
        "./node_modules/playwright-core/index.js",
      )
    : await import("playwright-core");

const open = async ({ runtime, executable, folder }: Start) => {
  process.env["TMPDIR"] = folder;
  const { chromium } = await load(runtime);

  return chromium.launch({
    ...(executable === undefined ? {} : { executablePath: executable }),
    chromiumSandbox: true,
    args: ["--host-resolver-rules=MAP * ~NOTFOUND", "--js-flags=--max-old-space-size=512"],
  });
};

const named = (within: Playwright.Frame | Playwright.Locator, name: string) => {
  const starting = new RegExp(`^${name.replaceAll(/[^\p{L}\p{N}\s]/gu, "\\$&")}\\s`);

  return [
    ...roles.map((role) => within.getByRole(role, { name, exact: true })),
    within.getByLabel(name, { exact: true }),
    ...roles.map((role) => within.getByRole(role, { name: starting })),
    within.getByText(name, { exact: true }),
    ...roles.map((role) => within.getByRole(role, { name })),
    within.getByLabel(name),
    within.getByText(name),
  ];
};

const called = async (frame: Playwright.Frame, name: string) => {
  const inFront = frame.locator("dialog:modal").last();

  for (const found of [...named(inFront, name), ...named(frame, name)]) {
    const visible = found.filter({ visible: true });

    if ((await visible.count()) > 0) {
      return visible.first();
    }
  }
  throw new Refused(`nothing on screen is called "${name}"`);
};

const fill = async (field: Playwright.Locator, text: string) => {
  const choices = field.locator("xpath=self::select");

  if ((await choices.count()) > 0) {
    await choices.selectOption({ label: text });
  } else {
    await field.fill(text);
  }
};

const take = async (page: Playwright.Page, frame: Playwright.Frame, step: Step) => {
  switch (step.do) {
    case "tap":
      return (await called(frame, step.on)).click();
    case "fill":
      return fill(await called(frame, step.on), step.with);
    case "press":
      return page.keyboard.press(step.key);
    case "scroll":
      return frame.evaluate(`scrollTo(0, ${step.to})`);
    case "back":
      return page.goBack();
  }
};

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";

type CallNook = (file: string, call: Call) => Promise<string>;

const looking = (start: Start, call: CallNook) => {
  const { folder, data, page: html, preview, measure, functions, asking } = start;
  const contents = outer(preview);
  let looks = 0;

  return async ({ view }: Ask, context: Playwright.BrowserContext): Promise<Answer> => {
    const address = new URL(view.path ?? "/", origin);

    if (address.origin !== origin) {
      return { type: "unseen", why: "A path starts with one /, such as /items/1." };
    }
    const file = join(folder, `${looks++}.db`);
    const errors = new Set<string>();
    const failed = (error: string) => {
      if (errors.size < mostErrors) {
        errors.add(error.slice(0, longestError));
      }
    };
    const waiting: Array<string> = [];

    await copy(data, file);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());

      if (url.origin !== origin) {
        return route.abort();
      }
      return url.pathname === sealedPath
        ? route.fulfill({ body: html, contentType: "text/html; charset=utf-8", headers: sealed })
        : route.fulfill({ body: contents, contentType: "text/html; charset=utf-8" });
    });
    await context.exposeFunction("nookBroke", (message: string) => {
      if (![...errors].some((error) => error.endsWith(`refused: ${message}`))) {
        failed(message);
      }
    });
    await context.exposeFunction("answerNook", async (name: string, input: Call["input"]) => {
      const wanted = functions.find((each) => each.name === name);

      waiting.push(name);
      try {
        if (wanted === undefined) {
          throw new Refused(`There's no function called ${name}.`);
        }
        const json = await call(file, { ...asking, called: wanted, input });

        return { value: JSON.parse(json), changed: wanted.kind === "mutation" };
      } catch (error) {
        const refused = firstLine(error);
        failed(`${name} refused: ${refused}`);

        return { refused, field: error instanceof Refused ? error.field : undefined };
      } finally {
        waiting.splice(waiting.indexOf(name), 1);
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(longestStep);
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().includes("Blocked autofocusing")) {
        failed(message.text());
      }
    });

    await page.goto(address.href);
    const frame = page.frames().find((each) => each.parentFrame() === page.mainFrame());

    if (frame === undefined) {
      return { type: "unseen", why: "The page didn't open." };
    }
    const settled = async () => {
      const until = performance.now() + longestSettling;
      let still = 0;

      while (still < 3 && performance.now() < until) {
        const moving = await frame.evaluate<number>(`new Promise((done) =>
          setTimeout(() => done(document.getAnimations().filter((each) =>
            each.playState === "running" && each.effect?.getTiming().iterations !== Infinity
          ).length), 50))`);
        still = moving === 0 && waiting.length === 0 ? still + 1 : 0;
      }
    };
    let notDone: string | undefined;

    await settled();
    for (const step of view.steps ?? []) {
      try {
        await take(page, frame, step);
        await settled();
      } catch (error) {
        notDone = `${JSON.stringify(step)}: ${firstLine(error)}`;
        break;
      }
    }
    for (const name of new Set(waiting)) {
      failed(`${name} hadn't answered after ${longestSettling / 1000} seconds.`);
    }
    await frame.evaluate(measure);

    return {
      type: "seen",
      measured: await frame.evaluate<Measured>("measureNook()"),
      picture: await page.screenshot(),
      errors: [...errors],
      notDone,
    };
  };
};

const usesTooMuch = (browser: ReadonlyArray<number>) =>
  Effect.promise(() => familyMemory(browser)).pipe(
    Effect.delay(betweenMeasuring),
    Effect.repeat({ until: (bytes) => bytes > mostBrowserMemory }),
    Effect.as<Answer>({ type: "unseen", why: "The page used too much memory, so it was stopped." }),
  );

export const answer = answerParent<Start, Ask, Answer>(async (start) => {
  await killWhenOverOrAlone(mostMemory);
  const browser = await open(start);
  const tooMuch = usesTooMuch(await children(process.pid));
  const nooks = ManagedRuntime.make(NookProcesses.layer);
  const look = looking(start, (file, call) =>
    nooks.runPromise(
      Effect.flatMap(NookProcesses, ({ using }) =>
        using(file, (ask) => ask({ type: "call", call })),
      ),
    ),
  );

  return (ask) =>
    Effect.acquireUseRelease(
      Effect.promise(() =>
        browser.newContext({
          viewport: screens[ask.view.screen],
          colorScheme: ask.view.dark ? "dark" : "light",
          hasTouch: ask.view.screen !== "computer",
          serviceWorkers: "block",
          timezoneId: start.timeZone,
          locale: start.locale,
        }),
      ),
      (context) =>
        Effect.tryPromise({
          try: () => look(ask, context),
          catch: (error): Answer => ({ type: "unseen", why: firstLine(error) }),
        }).pipe(
          Effect.catch(Effect.succeed),
          Effect.raceFirst(tooMuch),
          Effect.timeoutOrElse({
            duration: Duration.millis(ask.within),
            orElse: () =>
              Effect.succeed<Answer>({
                type: "unseen",
                why: `The page was still busy after ${ask.within / 1000} seconds, so it was stopped.`,
              }),
          }),
        ),
      (context) => Effect.promise(() => context.close()),
    );
});
