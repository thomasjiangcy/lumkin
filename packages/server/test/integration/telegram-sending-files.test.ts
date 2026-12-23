import { mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Redacted, type Scope } from "effect";

import { lumkinWith } from "#cli/serve.ts";
import { Telegram } from "#connections/telegram.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { telegramForApps } from "./connections/telegram-app.ts";
import { chatting } from "./chatting.ts";
import { startEmulator } from "./emulator.ts";
import { eventually, type Person, twoPeople, using } from "./home.ts";

const token = "123:fake";
const username = "lumkin_home_bot";
const account = 7;
const picture = "\u0089PNG\r\n\u001a\n and the rest";

const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

const sends = (when: string, files: ReadonlyArray<string>, more: object = {}) => ({
  id: when,
  times: 1,
  match: { textContains: when },
  reply: [{ type: "tool_call", name: "send_files", arguments: { files, ...more } }],
});

type Bot = Effect.Success<ReturnType<typeof startTelegramBot>>;

const withFiles = <A, E>(
  rules: ReadonlyArray<unknown>,
  test: (
    chat: ReturnType<typeof chatting>,
    got: (chat: number) => ReadonlyArray<unknown>,
    ana: Person,
    ask: Effect.Success<ReturnType<typeof using>>["ask"],
  ) => Effect.Effect<A, E, Scope.Scope>,
  refuses?: Parameters<typeof startTelegramBot>[2],
) =>
  Effect.gen(function* () {
    const bot: Bot = yield* startTelegramBot(token, username, refuses);
    const chat = chatting(bot, username);
    const { layer } = telegramForApps(Redacted.make(token));
    const got = (chat: number) =>
      bot.asked.flatMap(({ method, body }) =>
        method.startsWith("send") &&
        method !== "sendChatAction" &&
        String(body["chat_id"]) === String(chat)
          ? [[method, body["photo"] ?? body["video"] ?? body["document"] ?? body["text"]]]
          : [],
      );

    return yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const model = yield* startEmulator([
            ...rules,
            { id: "reply", reply: [{ type: "text", text: "Here you go." }] },
          ]);
          const page = yield* using(home, ana);
          const workspace = join(ana.folder, "workspace");

          mkdirSync(workspace, { recursive: true });
          writeFileSync(join(workspace, "map.png"), picture, "latin1");
          writeFileSync(join(workspace, 'Mum\'s "list" é.csv'), "socks,3");
          writeFileSync(join(workspace, "trip.mp4"), "");
          truncateSync(join(workspace, "trip.mp4"), 50_000_001);
          yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
          yield* page.ask("/connections/telegram", { token });
          const { text } = yield* page.ask("/connections/telegram/pairing", {});

          chat.says(account, `/start ${new URL(JSON.parse(text).link).searchParams.get("start")}`);
          yield* until(() => got(account).length === 1);

          return yield* test(
            chat,
            (from) => got(from).slice(from === account ? 1 : 0),
            ana,
            page.ask,
          );
        }),
      () => lumkinWith({ telegram: Telegram.layerAt(bot.url, layer) }),
    );
  }).pipe(Effect.scoped);

const photo = { name: "map.png", type: "image/png", text: picture };

it.live("sends files in order before the words, and a link to one too big for Telegram", () =>
  withFiles(
    [
      sends("Send the map", ["map.png", 'Mum\'s "list" é.csv']),
      sends("Send the original", ["map.png"], { originals: true }),
      sends("Send the trip", ["trip.mp4"]),
    ],
    (chat, got, _, ask) =>
      Effect.gen(function* () {
        chat.says(account, "Send the map");
        yield* until(() => got(account).length === 3);
        expect(got(account)).toEqual([
          ["sendPhoto", photo],
          ["sendDocument", { name: 'Mum\'s "list" é.csv', type: "text/csv", text: "socks,3" }],
          ["sendMessage", "Here you go."],
        ]);

        chat.says(account, "Send the original");
        yield* until(() => got(account).length === 5);
        expect(got(account)[3]).toEqual(["sendDocument", photo]);

        chat.says(account, "Send the trip");
        yield* until(() => got(account).length === 7);
        const words = chat.told(account).map(String).at(-2) ?? "";
        expect(words).toMatch(/^<b>trip\.mp4<\/b> · 50 MB\n<a href=".+">Open in Lumkin<\/a>$/);

        expect(
          chat.did("sendMessage").find(({ body }) => body["text"] === words)?.body,
        ).toMatchObject({ link_preview_options: { is_disabled: true } });

        const link = new URL(/href="([^"]+)"/.exec(words)?.[1] ?? "");
        const path = `${link.pathname}${link.search}`;
        const opened = yield* ask(path);
        expect(opened.location).toBe(path.replace("/download/", "/files/"));
        expect((yield* ask(opened.location ?? "")).status).toBe(200);
        expect((yield* ask(path, undefined, "")).location).toBe(
          `/sign-in?next=${encodeURIComponent(path)}`,
        );
      }),
  ),
);

it.live("sends what Telegram turns down another way, and carries on with the reply", () =>
  withFiles(
    [sends("Send the map", ["map.png"]), sends("Send the list", ['Mum\'s "list" é.csv'])],
    (chat, got) =>
      Effect.gen(function* () {
        chat.says(account, "Send the map");
        yield* until(() => got(account).length === 3);
        expect(got(account)).toEqual([
          ["sendPhoto", photo],
          ["sendDocument", photo],
          ["sendMessage", "Here you go."],
        ]);

        chat.says(account, "Send the list");
        yield* until(() => got(account).length === 6);
        expect(got(account)[4]).toEqual(["sendMessage", expect.stringContaining("Open in Lumkin")]);
        expect(got(account)[5]).toEqual(["sendMessage", "Here you go."]);
      }),
    ({ method, body }) =>
      method === "sendPhoto" || JSON.stringify(body["document"] ?? "").includes("socks"),
  ),
);

it.live("says when a kept file is gone, rather than holding up what comes after it", () => {
  let files = "";

  return withFiles(
    [sends("Send the map", ["map.png"])],
    (chat, got, ana) =>
      Effect.gen(function* () {
        files = join(ana.folder, "files");
        chat.says(account, "Send the map");
        yield* until(() => chat.told(account).length === 3);
        expect(got(account).slice(-2)).toEqual([
          ["sendMessage", "<b>map.png</b> couldn't be sent. Ask for it again."],
          ["sendMessage", "Here you go."],
        ]);
      }),
    ({ method }) => {
      if (method === "sendPhoto") {
        rmSync(files, { recursive: true });
      }
      return method === "sendPhoto";
    },
  );
});
