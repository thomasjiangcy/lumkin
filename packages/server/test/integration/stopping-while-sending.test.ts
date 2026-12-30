import { expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";

import { Telegram } from "#telegram/telegram.ts";
import { chatting } from "./chatting.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { telegramForApps } from "./connections/telegram-app.ts";
import { startEmulator } from "./emulator.ts";
import { eventually, newHome, untilStopped, using } from "./home.ts";
import { lumkinWith } from "./local-workspaces.ts";

const token = "123:fake";
const username = "lumkin_home_bot";
const account = 7;

const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

it.live("sends a reply once when Lumkin stops before Telegram has answered", () =>
  Effect.gen(function* () {
    const { home, people } = yield* newHome;
    const [ana] = people;
    const bot = yield* startTelegramBot(token, username);
    const chat = chatting(bot, username);
    const { layer } = telegramForApps(Redacted.make(token));
    const model = yield* startEmulator([
      {
        id: "later",
        match: { textContains: "Anyone there?" },
        reply: [{ type: "text", text: "Still here." }],
      },
      { id: "reply", reply: [{ type: "text", text: "Hello there." }] },
    ]);
    const times = (reply: string) => chat.told(account).filter((text) => text === reply).length;
    const running = <A, E>(effect: Effect.Effect<A, E>) =>
      untilStopped(home, effect, lumkinWith({ telegram: Telegram.layerAt(bot.url, layer) }));

    yield* running(
      Effect.gen(function* () {
        const page = yield* using(home, ana);

        yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
        yield* page.ask("/connections/telegram", { token });
        const { text } = yield* page.ask("/connections/telegram/pairing", {});

        chat.says(account, `/start ${new URL(JSON.parse(text).link).searchParams.get("start")}`);
        yield* until(() => chat.told(account).length === 1);
        bot.answersMessagesAfter(500);
        chat.says(account, "Hi");
        yield* until(() => times("Hello there.") === 1);
      }),
    );
    bot.answersMessagesAfter(0);
    chat.says(account, "Anyone there?");
    yield* running(until(() => times("Still here.") === 1));

    expect(times("Hello there.")).toBe(1);
  }).pipe(Effect.scoped),
);
