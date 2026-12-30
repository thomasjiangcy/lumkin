import { createHash } from "node:crypto";
import { mkdirSync, renameSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Redacted, type Scope } from "effect";

import { lumkinWith } from "./local-workspaces.ts";
import { Control } from "#control/control.ts";
import { Telegram } from "#telegram/telegram.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { telegramForApps } from "./connections/telegram-app.ts";
import { chatting } from "./chatting.ts";
import { calls, startEmulator } from "./emulator.ts";
import {
  eventually,
  type Home,
  inControl,
  inDatabase,
  type Person,
  savedBy,
  twoPeople,
  using,
} from "./home.ts";

const token = "123:fake";
const username = "lumkin_home_bot";
const account = 7;
const group = -100;
const picture = "\u0089PNG\r\n\u001a\n and the rest";

const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

const sends = (when: string, files: ReadonlyArray<string>, more: object = {}) => ({
  id: when,
  times: 1,
  match: { textContains: when },
  reply: [{ type: "tool_call", name: "thread__send_files", arguments: { files, ...more } }],
});

type Bot = Effect.Success<ReturnType<typeof startTelegramBot>>;

const withFiles = <A, E>(
  rules: ReadonlyArray<unknown>,
  test: (
    chat: ReturnType<typeof chatting>,
    got: (chat: number) => ReadonlyArray<unknown>,
    ana: Person,
    ask: Effect.Success<ReturnType<typeof using>>["ask"],
    home: Home,
    asked: Effect.Effect<string>,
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
            home,
            Effect.map(calls(model.url), (made) => JSON.stringify(made)),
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

const folderOfGroup = Effect.fnUntraced(function* (ana: Person) {
  const [folder = ""] = yield* inDatabase(ana, (database) =>
    database
      .prepare("select workspace_id as id from external_threads where external_id = ?")
      .all(String(group))
      .map(({ id }) => join(ana.folder, "groups", String(id))),
  );
  mkdirSync(folder, { recursive: true });

  return folder;
});

it.live("gives a group a link that anyone can open for 24 hours", () =>
  withFiles([sends("Send the trip", ["trip.mp4"])], (chat, _, ana, ask, home) =>
    Effect.gen(function* () {
      const visit = (path: string, range?: string) =>
        Effect.promise(async () => {
          const response = await fetch(`${home.url}${path}`, {
            headers: range === undefined ? {} : { range },
          });

          return {
            status: response.status,
            headers: Object.fromEntries(response.headers),
            size: (await response.arrayBuffer()).byteLength,
          };
        });

      chat.adds(account, group);
      chat.says(account, `@${username} Hello`, group);
      yield* until(() => chat.told(group).length === 1);
      const folder = yield* folderOfGroup(ana);
      renameSync(join(ana.folder, "workspace", "trip.mp4"), join(folder, "trip.mp4"));

      chat.says(account, `@${username} Send the trip`, group);
      yield* until(() => chat.told(group).length === 3);
      const [, words = ""] = chat.told(group).map(String);
      const [, link = ""] = /<a href="([^"]+)">Download<\/a>/.exec(words) ?? [];

      expect(words.replace(link, "")).toBe(
        '<b>trip.mp4</b> · 50 MB\n<a href="">Download</a>\nAnyone with this link can open it for 24 hours.',
      );
      expect(link).toMatch(new RegExp(`^${home.url}/shared/[\\w-]{43}$`));
      const { pathname } = new URL(link);

      expect(yield* visit(pathname)).toMatchObject({
        status: 200,
        size: 50_000_001,
        headers: {
          "content-disposition": "attachment; filename*=UTF-8''trip.mp4",
          "content-type": "video/mp4",
          "cache-control": "private, no-store",
        },
      });
      expect(yield* visit(pathname, "bytes=10-19")).toMatchObject({ status: 206, size: 10 });
      expect((yield* visit(`${pathname}x`)).status).toBe(404);
      expect((yield* ask(pathname.replace("/shared/", "/files/"))).status).toBe(404);
      expect(savedBy(ana.folder)).not.toContain(pathname.slice("/shared/".length));

      const expired = yield* inControl(
        home,
        Effect.gen(function* () {
          const control = yield* Control;
          const now = yield* Clock.currentTimeMillis;
          const [left] = yield* control`select expires_at - ${now} as ms from shared_files`;

          yield* control`update shared_files set expires_at = ${now}`;
          return Number(left?.["ms"]);
        }),
      );
      expect(expired).toBeGreaterThan(Duration.toMillis(Duration.hours(23)));
      expect(expired).toBeLessThanOrEqual(Duration.toMillis(Duration.hours(24)));

      const page = yield* ask(pathname, undefined, "");
      expect(page.status).toBe(404);
      expect(page.text).toContain('<div id="root">');
      expect(page.text).not.toContain("trip");
    }),
  ),
);

it.live("sends the copy it kept again, only in the chat it was sent to", () => {
  const again = `attachments/${createHash("sha256").update(picture, "latin1").digest("hex").slice(0, 8)}/map.png`;

  return withFiles(
    [
      sends("Send the map", ["map.png"]),
      sends("Same one again", [again]),
      sends("Try it here", [again]),
    ],
    (chat, got, ana, _, __, asked) =>
      Effect.gen(function* () {
        chat.says(account, "Send the map");
        yield* until(() => got(account).length === 2);
        rmSync(join(ana.folder, "workspace", "map.png"));

        chat.says(account, "Same one again");
        yield* until(() => got(account).length === 4);
        expect(got(account)[2]).toEqual(["sendPhoto", photo]);
        expect(yield* asked).toContain(`use: ${again}`);

        chat.adds(account, group);
        chat.says(account, `@${username} Try it here`, group);
        yield* until(() => got(group).length === 1);
        expect(got(group)).toEqual([["sendMessage", "Here you go."]]);
        expect(yield* asked).toContain(`Nothing was sent. ${again} doesn't exist.`);
      }),
  );
});

it.live("keeps files, and links to them, in the topic of the group where they were asked for", () =>
  withFiles([sends("Send both", ["map.png", "trip.mp4"])], (chat, _, ana) =>
    Effect.gen(function* () {
      const sent = (method: string) =>
        chat.did(method).flatMap(({ body }) => (Number(body["chat_id"]) === group ? [body] : []));

      chat.adds(account, group);
      chat.says(account, `@${username} Hello`, group);
      yield* until(() => sent("sendMessage").length === 1);
      const folder = yield* folderOfGroup(ana);
      for (const name of ["map.png", "trip.mp4"]) {
        renameSync(join(ana.folder, "workspace", name), join(folder, name));
      }
      chat.says(account, `@${username} Send both`, group, undefined, 40);
      yield* until(() => sent("sendMessage").length === 3);

      expect(sent("sendPhoto")).toMatchObject([{ message_thread_id: "40", photo }]);
      expect(sent("sendMessage").slice(1)).toMatchObject([
        { message_thread_id: 40, text: expect.stringContaining("trip.mp4") },
        {
          message_thread_id: 40,
          text: "Here you go.",
          reply_parameters: { message_id: 4, allow_sending_without_reply: true },
        },
      ]);
      expect(sent("sendMessage")[0]).not.toHaveProperty("message_thread_id");
      expect(sent("sendMessage")[1]).not.toHaveProperty("reply_parameters");
    }),
  ),
);
