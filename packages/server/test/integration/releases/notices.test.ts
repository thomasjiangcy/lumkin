import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, type Scope } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { lumkinWith } from "../local-workspaces.ts";
import { Telegram } from "#telegram/telegram.ts";
import { oldestApp } from "#releases/oldest-app.ts";
import { Releases } from "#releases/releases.ts";
import { Services } from "#releases/services.ts";
import { freePort } from "../../system/lumkin.ts";
import { chatting } from "../chatting.ts";
import { startEmulator } from "../emulator.ts";
import { startTelegramBot } from "../connections/telegram-api.ts";
import { telegramForApps } from "../connections/telegram-app.ts";
import {
  eventually,
  inDatabase,
  newHome,
  saidByItself,
  setTo,
  using,
  untilStopped,
  zoneWhere,
} from "../home.ts";
import { until } from "../waiting.ts";

const token = "123:fake";
const username = "lumkin_home_bot";
const me = 7;
const news = {
  en: ["Hold the microphone to talk", "Read an email <before> it's sent"],
  "zh-Hans": ["按住麦克风说话", "先看邮件再发送"],
};
const service = { unit: "lumkin.service", data: "", health: "" };

const publishing = Effect.gen(function* () {
  const published: { version: string; news: unknown } = { version: "0.29.0", news };
  const port = yield* freePort;

  yield* Layer.build(
    HttpRouter.serve(
      Layer.mergeAll(
        HttpRouter.add("GET", "/latest", () =>
          Effect.sync(() => HttpServerResponse.redirect(`/tag/v${published.version}`)),
        ),
        HttpRouter.add(
          "GET",
          "/download/:version/whats-new.json",
          Effect.map(HttpRouter.params, ({ version }) =>
            version === `v${published.version}` && published.news !== null
              ? HttpServerResponse.jsonUnsafe(published.news)
              : HttpServerResponse.empty({ status: 404 }),
          ),
        ),
      ),
      { disableLogger: true },
    ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" }))),
  );

  return { published, address: `http://127.0.0.1:${port}` };
});

const releasing = Effect.gen(function* () {
  const { home, people } = yield* newHome;
  const { published, address } = yield* publishing;
  const bot = yield* startTelegramBot(token, username);
  const { layer } = telegramForApps(Redacted.make(token));
  const updater = { started: 0, running: false };

  const as = <A, E>(running: string, effect: Effect.Effect<A, E, Scope.Scope>) =>
    untilStopped(
      home,
      effect,
      lumkinWith({ telegram: Telegram.layerAt(bot.url, layer), running }),
    ).pipe(
      Effect.provideService(Releases, { address, signedBy: () => "" }),
      Effect.provideService(Services, {
        ...Services.defaultValue(),
        find: () => Effect.succeed([service]),
        startUpdater: () =>
          Effect.sync(() => {
            updater.started += 1;
            updater.running = true;

            return "";
          }),
        isUpdating: () => Effect.sync(() => updater.running),
        whyFailed: () => Effect.succeed({ reason: "sandboxes" as const }),
      }),
    );

  return { home, people, published, updater, as, chat: chatting(bot, username) };
});

type Page = Effect.Success<ReturnType<typeof using>>;

const noticeIn = (page: Page) =>
  Effect.map(page.ask("/release"), ({ text }): unknown => JSON.parse(text));

const versionIn = (page: Page) =>
  Effect.map(page.ask("/version"), ({ text }): unknown => JSON.parse(text));

const shows = (page: Page, expected: unknown) =>
  eventually(Effect.filterOrFail(noticeIn(page), (notice) => isDeepStrictEqual(notice, expected)));

it.live("offers a new release to whoever runs Lumkin, and to nobody else", () =>
  Effect.gen(function* () {
    const { home, people, published, updater, as } = yield* releasing;
    const [operator, other] = people;
    const running = { version: "0.28.0", oldestApp };
    const ready = { version: "0.29.0", step: "ready", running: "0.28.0", news: news.en };

    yield* as(
      "0.28.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);
        const his = yield* using(home, other);
        const heard = yield* hers.listen;

        yield* shows(hers, ready);
        expect(yield* noticeIn(his)).toBeNull();
        expect((yield* his.ask("/release/0.29.0/update", {})).status).toBe(404);
        expect((yield* his.ask("/release/0.29.0/skip", {})).status).toBe(404);
        expect((yield* hers.ask("/release/0.28.5/update", {})).status).toBe(404);
        expect(yield* noticeIn(hers)).toEqual(ready);

        expect((yield* hers.ask("/release/0.29.0/skip", {})).status).toBe(204);
        expect(yield* noticeIn(hers)).toBeNull();
        yield* until(() => heard().includes("release-changed"));
        expect(yield* versionIn(hers)).toEqual({ ...running, canUpdate: true, release: ready });
        expect(yield* versionIn(his)).toEqual({ ...running, canUpdate: false, release: null });
      }),
    );
    expect(updater.started).toBe(0);
    yield* setTo(operator, "locale.language", "zh-Hans");

    yield* as(
      "0.28.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);

        yield* Effect.sleep("500 millis");
        expect(yield* noticeIn(hers)).toBeNull();
      }),
    );

    published.version = "0.30.0";
    yield* as(
      "0.28.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);
        const next = { version: "0.30.0", step: "ready", running: "0.28.0" };

        yield* shows(hers, { ...next, news: news["zh-Hans"] });
        expect((yield* hers.ask("/release/0.30.0/update", {})).status).toBe(204);
        expect((yield* hers.ask("/release/0.30.0/update", {})).status).toBe(404);
        expect((yield* hers.ask("/release/0.30.0/skip", {})).status).toBe(404);
        yield* shows(hers, { ...next, step: "updating", news: news["zh-Hans"] });
        yield* until(() => updater.running);

        updater.running = false;
        yield* shows(hers, { ...next, step: "failed", news: news["zh-Hans"] });
        expect((yield* hers.ask("/release/0.30.0/update", {})).status).toBe(204);
        yield* until(() => updater.running);
      }),
    );
    expect(updater.started).toBe(2);

    yield* as(
      "0.30.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);

        expect(yield* noticeIn(hers)).toMatchObject({ version: "0.30.0", step: "updating" });
        updater.running = false;
        yield* shows(hers, null);
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("still updates to a release the owner put off", () =>
  Effect.gen(function* () {
    const { home, people, updater, as } = yield* releasing;
    const [operator] = people;

    yield* as(
      "0.28.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);

        yield* shows(hers, { version: "0.29.0", step: "ready", running: "0.28.0", news: news.en });
        expect((yield* hers.ask("/release/0.29.0/skip", {})).status).toBe(204);
        expect((yield* hers.ask("/release/0.29.0/update", {})).status).toBe(204);
        yield* until(() => updater.running);

        updater.running = false;
        yield* shows(hers, { version: "0.29.0", step: "failed", running: "0.28.0", news: news.en });
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("still offers a release that doesn't say what's new, and none when that's turned off", () =>
  Effect.gen(function* () {
    const { home, people, published, updater, as } = yield* releasing;
    const [operator] = people;

    published.news = { en: "not a list" };
    yield* as(
      "0.28.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);

        yield* shows(hers, { version: "0.29.0", step: "ready", running: "0.28.0", news: [] });
      }),
    );
    yield* inDatabase(operator, (database) =>
      database.exec(
        "insert into settings (key, value, changed_at) values ('releases.notify', 'false', 0)",
      ),
    );
    yield* as(
      "0.28.0",
      Effect.gen(function* () {
        const hers = yield* using(home, operator);

        expect(yield* noticeIn(hers)).toBeNull();
        expect((yield* hers.ask("/release/0.29.0/update", {})).status).toBe(204);
        yield* until(() => updater.running);
        updater.running = false;
        yield* shows(hers, { version: "0.29.0", step: "failed", running: "0.28.0", news: [] });
      }),
    );
  }).pipe(Effect.scoped),
);

it.live(
  "tells the owner on Telegram in the day, in one message that keeps up with the update",
  () =>
    Effect.gen(function* () {
      const { home, people, published, updater, as, chat } = yield* releasing;
      const [operator] = people;
      const model = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hello." }] },
      ]);
      const told = () => chat.told(me).filter((text) => text !== "Hello.");
      const edits = () => chat.did("editMessageText").map(({ body }) => body);
      const latest = () => edits().at(-1);
      const offer = [
        "There's a new version of me. New in 0.29:",
        "• Hold the microphone to talk",
        "• Read an email &lt;before&gt; it's sent",
        "",
        "Updating takes about a minute, and I'm only away for a few seconds.",
      ].join("\n");
      const endsWith = (words: string) =>
        until(() => String(latest()?.["text"]).endsWith(`\n\n${words}`));

      published.version = "0.28.0";
      yield* as(
        "0.28.0",
        Effect.gen(function* () {
          const hers = yield* using(home, operator);

          yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
          yield* hers.ask("/connections/telegram", { token });
          const { text } = yield* hers.ask("/connections/telegram/pairing", {});

          chat.says(me, `/start ${new URL(JSON.parse(text).link).searchParams.get("start")}`);
          yield* until(() => told().length === 1);
          chat.says(me, "Hi");
          yield* until(() => chat.told(me).includes("Hello."));
        }),
      );

      published.version = "0.29.0";
      yield* setTo(operator, "locale.time_zone", yield* zoneWhere(2));
      yield* as(
        "0.28.0",
        Effect.gen(function* () {
          yield* shows(yield* using(home, operator), {
            version: "0.29.0",
            step: "ready",
            running: "0.28.0",
            news: news.en,
          });
          yield* Effect.sleep("500 millis");
          expect(told()).toHaveLength(1);
        }),
      );

      yield* setTo(operator, "locale.time_zone", yield* zoneWhere(12));
      yield* as(
        "0.28.0",
        Effect.gen(function* () {
          yield* until(() => told().length === 2);
          expect(chat.did("sendMessage").at(-1)?.body).toMatchObject({
            text: offer,
            reply_markup: {
              inline_keyboard: [
                [
                  { text: "Not now", callback_data: "skip:0.29.0" },
                  { text: "Update", callback_data: "update:0.29.0" },
                ],
              ],
            },
          });

          chat.presses(8, "update:0.29.0");
          chat.presses(me, "update:0.28.5");
          yield* Effect.sleep("300 millis");
          expect(updater.started).toBe(0);

          chat.presses(me, "update:0.29.0");
          yield* endsWith("Updating…");
          expect(latest()?.["reply_markup"]).toBeUndefined();
          yield* until(() => updater.running);

          updater.running = false;
          yield* until(() => latest()?.["reply_markup"] !== undefined);
          expect(latest()).toMatchObject({
            text: "I couldn't update. I'm still on 0.28, with everything as it was.",
            reply_markup: {
              inline_keyboard: [
                [{ text: "Not now" }, { text: "Try again", callback_data: "update:0.29.0" }],
              ],
            },
          });
          yield* until(() => told().length === 3);
          expect(told().at(-1)).toMatch(
            /^I couldn't update to 0\.29, so I'm still on 0\.28\. .*can't open them yet/,
          );
        }),
      );

      yield* as(
        "0.28.0",
        Effect.gen(function* () {
          yield* Effect.sleep("500 millis");
          expect(told()).toHaveLength(3);
          chat.presses(me, "update:0.29.0");
          yield* endsWith("Updating…");
          yield* until(() => updater.running);
        }),
      );

      yield* as(
        "0.29.0",
        Effect.gen(function* () {
          yield* Effect.sleep("300 millis");
          expect(latest()?.["text"]).toBe(`${offer}\n\nUpdating…`);
          updater.running = false;
          yield* endsWith("Updated to 0.29.");
          expect(latest()?.["text"]).toBe(`${offer}\n\nUpdated to 0.29.`);
        }),
      );
      expect(told()).toHaveLength(3);

      published.version = "0.30.0";
      published.news = null;
      yield* as(
        "0.29.0",
        Effect.gen(function* () {
          yield* until(() => told().length === 4);
          expect(told().at(-1)).toBe(
            "There's a new version of me.\n\nUpdating takes about a minute, and I'm only away for a few seconds.",
          );
        }),
      );

      published.version = "0.31.0";
      published.news = news;
      yield* as(
        "0.29.0",
        Effect.gen(function* () {
          yield* until(() => String(latest()?.["text"]).includes("New in 0.31:"));
          chat.presses(me, "skip:0.31.0");
          yield* endsWith("Not now.");
          expect(latest()?.["reply_markup"]).toBeUndefined();
          expect(told()).toHaveLength(4);
          yield* eventually(
            Effect.filterOrFail(saidByItself(operator, me), (said) => said.length === 6),
          );
        }),
      );
      expect(
        new Set(
          edits()
            .slice(-2)
            .map(({ message_id }) => message_id),
        ).size,
      ).toBe(1);
      expect(updater.started).toBe(2);
      expect(yield* saidByItself(operator, me)).toEqual([
        { kind: "release", version: "0.29.0" },
        expect.stringMatching(/^I couldn't update to 0\.29/),
        "Lumkin was updated to 0.29.0.",
        { kind: "release", version: "0.30.0" },
        expect.stringMatching(/^The card offers 0\.31\.0 now\..*New in 0\.31:/s),
        "They don't want to update to 0.31.0 now.",
      ]);
    }).pipe(Effect.scoped),
);
