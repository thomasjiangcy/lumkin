import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { lumkinWith } from "../local-workspaces.ts";
import { Telegram } from "#telegram/telegram.ts";
import { newPasskeyLink } from "#login/links.ts";
import { chatting } from "../chatting.ts";
import { startTelegramBot } from "../connections/telegram-api.ts";
import {
  eventually,
  type Home,
  inControl,
  inControlFile,
  type Person,
  saidByItself,
  twoPeople,
  using,
} from "../home.ts";
import { newPasskey } from "./passkey.ts";

const windows =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const signingIn = Effect.fnUntraced(function* (home: Home, person: Person) {
  const page = yield* using(home, person);
  const passkey = newPasskey(home.url);
  const challenge = (path: string, body: unknown) =>
    Effect.map(page.ask(path, body), ({ text }) => JSON.parse(text).challenge);
  const setup = yield* inControl(home, newPasskeyLink(new URL(home.url)));
  const token = new URL(setup).hash.slice(1);
  const response = passkey.register(yield* challenge("/setup/options", { token }));

  expect((yield* page.ask("/setup", { token, response }, "")).status).toBe(204);

  const signIn = Effect.gen(function* () {
    const response = passkey.signIn(yield* challenge("/sign-in/options", {}));
    const signedIn = yield* Effect.promise(() =>
      fetch(`${home.url}/sign-in`, {
        method: "POST",
        headers: { origin: home.url, "content-type": "application/json", "user-agent": windows },
        body: JSON.stringify({ response }),
      }),
    );

    expect(signedIn.status).toBe(204);
    return (signedIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  });
  const unconfirmed = (cookie: string) =>
    Effect.map(page.ask("/sign-ins", undefined, cookie), ({ text }): ReadonlyArray<string> =>
      JSON.parse(text).flatMap((each: { id: string; unconfirmed: boolean }) =>
        each.unconfirmed ? [each.id] : [],
      ),
    );
  const confirm = (id: string | undefined, cookie: string) =>
    Effect.map(page.ask(`/sign-ins/${id}/confirm`, {}, cookie), ({ status }) => status);
  const end = (id: string | undefined, cookie: string) =>
    Effect.map(page.ask(`/sign-ins/${id}`, undefined, cookie, "DELETE"), ({ status }) => status);

  return { page, signIn, unconfirmed, confirm, end };
});

it.live("asks about a new sign-in only where you were already signed in", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const { page, signIn, unconfirmed, confirm, end } = yield* signingIn(home, ana);
      const his = yield* using(home, ben);
      const heard = yield* page.listen;

      expect(yield* unconfirmed(page.cookie)).toEqual([]);

      const second = yield* signIn;
      yield* eventually(
        Effect.suspend(() =>
          heard().includes("sign-ins-changed") ? Effect.void : Effect.fail("Not yet"),
        ),
      );
      const [asked, ...rest] = yield* unconfirmed(page.cookie);
      expect(asked).toBeDefined();
      expect(rest).toEqual([]);
      expect(yield* unconfirmed(second)).toEqual([]);
      expect(yield* unconfirmed(his.cookie)).toEqual([]);

      expect(yield* confirm(asked, second)).toBe(404);
      expect(yield* confirm(asked, his.cookie)).toBe(404);
      expect(yield* unconfirmed(page.cookie)).toEqual([asked]);

      const third = yield* signIn;
      const [newest] = (yield* unconfirmed(page.cookie)).filter((id) => id !== asked);
      expect(newest).toBeDefined();
      expect(yield* unconfirmed(second)).toEqual([]);
      expect(yield* confirm(newest, second)).toBe(404);

      expect(yield* confirm(asked, page.cookie)).toBe(204);
      expect(yield* confirm(asked, page.cookie)).toBe(404);
      expect(yield* unconfirmed(page.cookie)).toEqual([newest]);
      expect(yield* unconfirmed(second)).toEqual([newest]);

      expect(yield* end(newest, second)).toBe(204);
      expect(yield* unconfirmed(page.cookie)).toEqual([]);
      expect((yield* page.ask("/sign-ins", undefined, third)).status).toBe(401);
    }),
  ),
);

it.live("asks on the only device left, though nobody confirmed that one", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { page, signIn, unconfirmed, confirm } = yield* signingIn(home, ana);
      const left = yield* signIn;
      yield* page.ask("/sign-ins", undefined, left, "DELETE");
      yield* signIn;

      const [asked] = yield* unconfirmed(left);
      expect(asked).toBeDefined();
      expect(yield* confirm(asked, left)).toBe(204);
    }),
  ),
);

it.live("asks on Telegram too, and closes the question wherever it's answered", () =>
  Effect.gen(function* () {
    const token = "123:fake";
    const username = "lumkin_home_bot";
    const account = 7;
    let blocked = false;
    const bot = yield* startTelegramBot(token, username, ({ body }) =>
      blocked && body["chat_id"] === account ? "blocked" : false,
    );
    const chat = chatting(bot, username);
    const words = "New sign-in: Chrome on Windows. Was it you?";
    const until = (done: () => boolean) =>
      eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));
    const asked = () =>
      chat.did("sendMessage").filter(({ body }) => String(body["text"]).startsWith("New sign-in"));
    const closed = () => chat.did("editMessageText").map(({ body }) => body["text"]);

    yield* twoPeople(
      ([ana], home) =>
        Effect.gen(function* () {
          const { page, signIn, unconfirmed, confirm } = yield* signingIn(home, ana);
          const works = (cookie: string) =>
            Effect.map(page.ask("/sign-ins", undefined, cookie), ({ status }) => status === 200);

          yield* signIn;
          const pair = Effect.fnUntraced(function* (from: number) {
            const { text } = yield* page.ask("/connections/telegram/pairing", {});
            chat.says(from, `/start ${new URL(JSON.parse(text).link).searchParams.get("start")}`);
            yield* until(() => chat.told(from).length === 1);
          });

          yield* page.ask("/connections/telegram", { token });
          yield* pair(account);
          const before = yield* unconfirmed(page.cookie);

          const intruder = yield* signIn;
          yield* until(() => asked().length === 1);
          const [first] = (yield* unconfirmed(page.cookie)).filter((id) => !before.includes(id));
          expect(asked()[0]?.body).toEqual({
            chat_id: account,
            text: words,
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [
                  { text: "No, sign it out", callback_data: `out:${first}` },
                  { text: "Yes, it was me", callback_data: `mine:${first}` },
                ],
              ],
            },
          });

          const updates = yield* Effect.promise(() =>
            fetch(`${home.url}/updates`, { headers: { cookie: intruder } }),
          );
          chat.presses(account, `out:${first}`);
          yield* until(() => closed().length === 1);
          expect(closed()).toEqual([`${words}\n\nSigned out.`]);
          expect(yield* works(intruder)).toBe(false);
          expect(yield* Effect.promise(() => updates.text())).toContain("listening");

          const pressed = yield* signIn;
          yield* until(() => asked().length === 2);
          const [second] = (yield* unconfirmed(page.cookie)).filter((id) => !before.includes(id));
          chat.presses(8, `out:${second}`);
          chat.presses(account, `mine:${second}`);
          yield* until(() => closed().length === 2);
          expect(closed()[1]).toBe(`${words}\n\nIt was you.`);
          expect(yield* works(pressed)).toBe(true);
          expect(yield* unconfirmed(page.cookie)).toEqual(before);

          const saved = saidByItself(ana, account);
          yield* eventually(Effect.filterOrFail(saved, (all) => all.length === 4));
          expect(yield* saved).toEqual([
            { kind: "sign-in", id: first },
            "The new sign-in was signed out.",
            { kind: "sign-in", id: second },
            "They said the new sign-in was them.",
          ]);
          expect(asked()).toHaveLength(2);

          yield* signIn;
          yield* until(() => asked().length === 3);
          const [third] = (yield* unconfirmed(page.cookie)).filter((id) => !before.includes(id));
          expect(yield* confirm(third, page.cookie)).toBe(204);
          yield* until(() => closed().length === 3);
          expect(closed()[2]).toBe(`${words}\n\nIt was you.`);

          const leaving = yield* signIn;
          yield* until(() => asked().length === 4);
          expect((yield* page.ask("/sign-out", {}, leaving)).status).toBe(204);
          yield* until(() => closed().length === 4);
          expect(closed()[3]).toBe(`${words}\n\nSigned out.`);
          expect(asked()).toHaveLength(4);

          yield* signIn;
          yield* until(() => asked().length === 5);
          expect((yield* page.ask("/sign-ins", undefined, undefined, "DELETE")).status).toBe(204);
          yield* until(() => closed().length === 5);
          expect(closed()[4]).toBe(`${words}\n\nSigned out.`);

          blocked = true;
          yield* signIn;
          yield* until(() => asked().length === 6);
          blocked = false;
          chat.unblocks(account);
          yield* until(() => asked().length === 7);

          const asks = Effect.map(
            saidByItself(ana, account),
            (all) => all.filter((each) => typeof each === "object").length,
          );
          yield* eventually(Effect.filterOrFail(asks, (count) => count === 6));
          yield* inControlFile(home, (database) =>
            database.exec(`
              insert into new_sign_ins (session_id, member_id, device, created_at,
                provider, external_id, external_message_id)
              select id, member_id, device, (select max(created_at) from new_sign_ins),
                'telegram', '${account}', '9999'
              from sessions where id not in (select session_id from new_sign_ins)
                and member_id in (select member_id from new_sign_ins)
            `),
          );
          yield* signIn;
          yield* until(() => asked().length === 8);
          yield* eventually(Effect.filterOrFail(asks, (count) => count === 8));

          yield* pair(9);
          yield* signIn;
          yield* until(() => asked().length === 9);
          expect(asked().map(({ body }) => body["chat_id"])).toEqual([7, 7, 7, 7, 7, 7, 7, 7, 9]);
        }),
      () => lumkinWith({ telegram: Telegram.layerAt(bot.url) }),
    );
  }).pipe(Effect.scoped),
);
