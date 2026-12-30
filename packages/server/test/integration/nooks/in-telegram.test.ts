import { createHmac } from "node:crypto";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Clock, Effect, Redacted, type Scope } from "effect";
import type { Page } from "playwright-core";

import { lumkinWith } from "../local-workspaces.ts";
import { Telegram } from "#telegram/telegram.ts";
import { Control } from "#control/control.ts";
import { linkAccount, unlinkMember } from "#control/linked.ts";
import { startTelegramBot } from "../connections/telegram-api.ts";
import { telegramForApps } from "../connections/telegram-app.ts";
import {
  type Home,
  inControl,
  inDatabase,
  inFile,
  type Person,
  twoPeople,
  using,
} from "../home.ts";
import { signedInTab, withBrowser } from "./browsing.ts";
import { publishingIn, startThingsCalled, thingsIn } from "./publishing-things.ts";

const token = "123:fake";
const [owner, other, stranger, guest] = [7, 8, 9, 10];
const family = "-100";
const hour = 60 * 60;

const signingAt =
  (now: number) =>
  (key: string, account: number, age = 0) => {
    const fields = {
      auth_date: String(Math.floor(now / 1000) - age),
      query_id: "AAF=+&",
      signature: "for-others_to-check",
      user: JSON.stringify({ id: account, first_name: "Zoë & co", language_code: "en" }),
    };
    const secret = createHmac("sha256", "WebAppData").update(key).digest();
    const hash = createHmac("sha256", secret)
      .update(
        `auth_date=${fields.auth_date}\nquery_id=${fields.query_id}\nsignature=${fields.signature}\nuser=${fields.user}`,
      )
      .digest("hex");

    return new URLSearchParams({ ...fields, hash }).toString();
  };

type Bot = Effect.Success<ReturnType<typeof startTelegramBot>>;

const withTelegram = <A, E>(
  test: (here: {
    readonly home: Home;
    readonly bot: Bot;
    readonly people: readonly [Person, Person];
    readonly mine: Effect.Success<ReturnType<typeof using>>;
    readonly signedBy: ReturnType<typeof signingAt>;
    readonly nook: Effect.Success<ReturnType<typeof thingsIn>>;
  }) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const bot = yield* startTelegramBot(token, "lumkin_home_bot");
    const { layer } = telegramForApps(Redacted.make(token));

    return yield* twoPeople(
      (people, home) =>
        Effect.gen(function* () {
          const mine = yield* using(home, people[0]);

          yield* mine.ask("/connections/telegram", { token });
          yield* inControl(home, linkAccount("telegram", String(owner), people[0].id));
          yield* inControl(home, linkAccount("telegram", String(other), people[1].id));

          return yield* test({
            home,
            bot,
            people,
            mine,
            signedBy: signingAt(yield* Clock.currentTimeMillis),
            nook: yield* thingsIn(home),
          });
        }),
      () => lumkinWith({ telegram: Telegram.layerAt(bot.url, layer) }),
    );
  }).pipe(Effect.scoped);

const shareWithFamily = (home: Home, bot: Bot, ownerId: string, nook: string, level: string) =>
  inControl(
    home,
    Effect.gen(function* () {
      const control = yield* Control;
      const group = { provider: "telegram", external_id: family, created_at: 0 };

      bot.becomesIn(Number(family), guest, { status: "member" });
      yield* control`insert into linked_groups ${control.insert({ ...group, member_id: ownerId })}`;
      yield* control`insert into nook_groups ${control.insert({ ...group, nook_id: nook, level, posted_at: 0 })}`;
    }),
  );

const inside = (tab: Page) => tab.frameLocator("iframe");

it.live("opens a nook in Telegram without a passkey, and keeps it up to date", () =>
  withTelegram(({ home, people: [me], signedBy, nook: { id } }) =>
    Effect.gen(function* () {
      const browser = yield* withBrowser;
      const laptop = yield* signedInTab(browser, home, me.id);

      yield* Effect.promise(async () => {
        const phone = await (await browser.newContext()).newPage();
        const opened = `${home.url}/telegram/nooks/${id}`;
        const told = () => phone.evaluate<ReadonlyArray<ReadonlyArray<string>>>("window.told");

        await phone.addInitScript(`
          window.told = [];
          window.TelegramWebviewProxy = { postEvent: (...event) => window.told.push(event) };
        `);
        await phone.goto(
          `${opened}#${new URLSearchParams({ tgWebAppData: signedBy(token, owner), tgWebAppVersion: "9.1" }).toString()}`,
        );
        await inside(phone).getByText("Bread").waitFor();
        expect(phone.url()).toBe(`${home.url}/nooks/${id}`);
        expect(await phone.locator("header").count()).toBe(0);
        expect(await told()).toEqual([
          ["web_app_expand", "{}"],
          ["web_app_setup_swipe_behavior", '{"allow_vertical_swipe":false}'],
        ]);

        await laptop.goto(`${home.url}/nooks/${id}`);
        await inside(laptop).getByRole("button", { name: "Add" }).click();
        await inside(laptop).getByRole("textbox", { name: "Name" }).fill("Eggs");
        await inside(laptop).getByRole("button", { name: "Save" }).click();
        await inside(phone).getByText("Eggs").waitFor();

        await inside(phone).getByRole("button", { name: "Milk" }).click();
        await phone.getByRole("button", { name: "Back" }).click();
        await inside(phone).getByRole("button", { name: "Bread" }).waitFor();
        await phone.reload();
        await inside(phone).getByText("Eggs").waitFor();

        await phone.goto("about:blank");
        await phone.goto(
          `${opened}/items/2#${new URLSearchParams({ tgWebAppData: signedBy(token, owner) }).toString()}`,
        );
        await inside(phone).getByRole("heading", { name: "Milk" }).waitFor();

        await phone.context().clearCookies();
        await inside(phone).getByRole("button", { name: "Finish" }).click();
        await phone.getByRole("button", { name: "Open browser" }).waitFor();
      });
    }),
  ),
);

it.live("offers their browser when Telegram can't say who they are", () =>
  withTelegram(({ home, signedBy, nook: { id } }) =>
    Effect.gen(function* () {
      const browser = yield* withBrowser;

      yield* Effect.promise(async () => {
        const phone = await (await browser.newContext()).newPage();
        const told = () => phone.evaluate<ReadonlyArray<ReadonlyArray<string>>>("window.told");
        const at = `${home.url}/telegram/nooks/${id}`;

        await phone.goto(at);
        await phone.waitForURL(`${home.url}/sign-in?next=${encodeURIComponent(`/nooks/${id}`)}`);

        await phone.addInitScript(`
          window.told = [];
          window.TelegramWebviewProxy = { postEvent: (...event) => window.told.push(event) };
        `);
        await phone.goto(
          `${at}#${new URLSearchParams({ tgWebAppData: signedBy(token, stranger) }).toString()}`,
        );
        await phone.getByRole("button", { name: "Open browser" }).click();
        await phone.waitForFunction("window.told.length > 0");
        expect(await told()).toEqual([
          ["web_app_open_link", JSON.stringify({ url: `${home.url}/nooks/${id}` })],
        ]);
      });
    }),
  ),
);

it.live("lets Telegram open nooks and nothing else, and only while the account is theirs", () =>
  withTelegram(({ home, people: [me], mine: { ask }, signedBy, nook: { id, first } }) =>
    Effect.gen(function* () {
      const start = (signed: string) => ask("/telegram/visits", { signed, nook: id }, "");
      const nook = `/api/nooks/${id}`;
      const call = { function: "items", input: { done: false }, version: first };

      for (const signed of [
        "",
        "hash=",
        "user=%7B%22id%22%3A7%7D&auth_date=1",
        signedBy("123:other", owner),
        signedBy(token, owner).replace("%3A7%2C", "%3A8%2C"),
        signedBy(token, stranger),
        signedBy(token, owner, 25 * hour),
      ]) {
        expect(yield* start(signed), signed).toMatchObject({ status: 403, cookie: "" });
      }

      const mine = (yield* start(signedBy(token, owner, 23 * hour))).cookie;
      const theirs = (yield* start(signedBy(token, other))).cookie;
      const statuses = Effect.fnUntraced(function* (cookie: string) {
        const answers = [
          yield* ask(nook, undefined, cookie),
          yield* ask(`${nook}/versions/${first}/page`, undefined, cookie),
          yield* ask(`${nook}/calls`, call, cookie),
          yield* ask(`/nooks/${id}`, undefined, cookie),
        ];

        return answers.map(({ status }) => status);
      });

      expect(yield* statuses(mine)).toEqual([200, 200, 200, 200]);
      expect(yield* statuses(theirs)).toEqual([404, 404, 404, 200]);
      expect(yield* statuses("")).toEqual([401, 401, 401, 302]);

      for (const path of [
        "/api/nooks",
        "/threads/main/events",
        "/connections",
        "/sign-ins",
        "/updates",
      ]) {
        expect((yield* ask(path, undefined, mine)).status, path).toBe(401);
      }
      expect((yield* ask("/", undefined, mine)).location).toBe("/sign-in");
      expect((yield* ask("/nooks", undefined, mine)).location).toBe("/sign-in?next=%2Fnooks");

      yield* inControl(home, unlinkMember("telegram", me.id));
      expect(yield* statuses(mine)).toEqual([404, 404, 404, 200]);
      expect((yield* start(signedBy(token, owner))).status).toBe(403);
    }),
  ),
);

it.live("opens the nook a group's button is for, for those with a Lumkin here", () =>
  withTelegram(({ home, signedBy, nook: { id } }) =>
    Effect.gen(function* () {
      const browser = yield* withBrowser;

      yield* Effect.promise(async () => {
        const phone = await (await browser.newContext()).newPage();
        const opens = async (nook: string, account: number) => {
          const start = new URLSearchParams({
            tgWebAppStartParam: Buffer.from(nook).toString("base64url"),
          }).toString();
          const signed = new URLSearchParams({ tgWebAppData: signedBy(token, account) }).toString();

          await phone.goto("about:blank");
          await phone.goto(`${home.url}/telegram?${start}#${signed}`);
        };

        await phone.goto(`${home.url}/telegram`);
        await phone.waitForURL(`${home.url}/sign-in?next=%2Fnooks`);

        await phone.addInitScript("window.TelegramWebviewProxy = { postEvent: () => {} };");
        await opens(id, owner);
        await inside(phone).getByText("Bread").waitFor();
        expect(phone.url()).toBe(`${home.url}/nooks/${id}`);
        await opens(`${id}/items/2`, owner);
        await inside(phone).getByRole("heading", { name: "Milk" }).waitFor();

        await phone.context().clearCookies();
        await opens(id, stranger);
        await phone.getByText("Only people in a group it's shared with can open this.").waitFor();
        for (const elsewhere of ["", "../threads", "//example.com"]) {
          await opens(elsewhere, owner);
          await phone.getByText("Your nooks open in your browser.").waitFor();
        }
      });
    }),
  ),
);

it.live("lets someone in a group use its nook without a Lumkin, and nothing else", () =>
  withTelegram(({ home, bot, people: [me], mine: { ask }, signedBy, nook: { id, first } }) =>
    Effect.gen(function* () {
      const secret = yield* startThingsCalled("Secret plans", "plans").pipe(
        Effect.provide(publishingIn(home.root)),
        Effect.scoped,
      );
      const start = (account: number, nook = id) =>
        ask("/telegram/visits", { signed: signedBy(token, account), nook }, "");
      const calls = (cookie: string, name: string, input: object) =>
        ask(`/api/nooks/${id}/calls`, { function: name, input, version: first }, cookie);
      const setLevel = (level: string) =>
        inControl(
          home,
          Effect.flatMap(Control, (control) => control`update nook_groups set level = ${level}`),
        );

      yield* shareWithFamily(home, bot, me.id, id, "use");
      expect((yield* start(stranger)).status).toBe(403);
      expect((yield* start(guest, secret.id)).status).toBe(403);

      const { cookie, text } = yield* start(guest);
      expect(JSON.parse(text)).toEqual({ guest: true });
      expect((yield* ask(`/api/nooks/${id}`, undefined, cookie)).status).toBe(200);
      expect((yield* ask(`/nooks/${id}`, undefined, cookie)).status).toBe(200);
      expect((yield* calls(cookie, "addItem", { title: "Eggs" })).status).toBe(200);

      const [writer] = yield* inFile(join(home.root, "nooks", id, "nook.db"), (database) =>
        database.prepare("select member_id from writes order by seq desc limit 1").all(),
      );
      const known = yield* inDatabase(me, (database) =>
        database
          .prepare("select person_id, name from identities where external_id = ?")
          .all(String(guest)),
      );
      expect(known).toEqual([{ person_id: writer?.["member_id"], name: "Zoë & co" }]);

      for (const path of [
        `/api/nooks/${secret.id}`,
        `/api/nooks/${secret.id}/versions/${secret.first}/page`,
      ]) {
        expect((yield* ask(path, undefined, cookie)).status, path).toBe(404);
      }
      for (const path of ["/api/nooks", "/threads/main/events", "/connections", "/updates"]) {
        expect((yield* ask(path, undefined, cookie)).status, path).toBe(401);
      }

      yield* setLevel("see");
      expect((yield* calls(cookie, "items", { done: false })).text).toContain("Eggs");
      expect((yield* calls(cookie, "addItem", { title: "Jam" })).status).toBe(403);

      yield* inControl(
        home,
        Effect.flatMap(Control, (control) => control`delete from nook_groups`),
      );
      expect((yield* calls(cookie, "items", { done: false })).status).toBe(404);
      expect((yield* ask(`/api/nooks/${id}`, undefined, cookie)).status).toBe(404);
    }),
  ),
);

it.live("opens a group's nook for a guest, keeps it up to date, and closes it with the group", () =>
  withTelegram(({ home, bot, people: [me], signedBy, nook: { id } }) =>
    Effect.gen(function* () {
      const browser = yield* withBrowser;
      const laptop = yield* signedInTab(browser, home, me.id);
      const start = new URLSearchParams({
        tgWebAppStartParam: Buffer.from(id).toString("base64url"),
      }).toString();
      const signed = new URLSearchParams({ tgWebAppData: signedBy(token, guest) }).toString();
      const at = `${home.url}/telegram?${start}#${signed}`;
      const add = async (tab: Page, title: string) => {
        await inside(tab).getByRole("button", { name: "Add" }).click();
        await inside(tab).getByRole("textbox", { name: "Name" }).fill(title);
        await inside(tab).getByRole("button", { name: "Save" }).click();
      };

      yield* shareWithFamily(home, bot, me.id, id, "use");

      const phone = yield* Effect.promise(async () => {
        const phone = await (await browser.newContext()).newPage();
        await phone.addInitScript("window.TelegramWebviewProxy = { postEvent: () => {} };");
        await phone.goto(at);
        await inside(phone).getByText("Bread").waitFor();

        await laptop.goto(`${home.url}/nooks/${id}`);
        await add(phone, "Eggs");
        await inside(laptop).getByText("Eggs").waitFor();
        await add(laptop, "Jam");
        await inside(phone).getByText("Jam").waitFor();
        await phone.reload();
        await inside(phone).getByText("Jam").waitFor();

        const website = await (
          await browser.newContext({ permissions: ["local-network-access"] })
        ).newPage();
        await website.route("https://web.telegram.org/", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: `<iframe allow="local-network-access" src="${at}"></iframe>`,
          }),
        );
        await website.goto("https://web.telegram.org/");
        const framed = inside(website);
        await framed.getByText("Open this in the Telegram app.").waitFor();
        expect(await framed.getByRole("button").count()).toBe(0);

        return phone;
      });

      yield* inControl(
        home,
        Effect.flatMap(Control, (control) => control`delete from nook_groups`),
      );
      yield* Effect.promise(async () => {
        await phone.reload();
        await phone.getByText("This nook isn't here any more.").waitFor();
        expect(await phone.getByRole("link").count()).toBe(0);
      });
    }),
  ),
);
