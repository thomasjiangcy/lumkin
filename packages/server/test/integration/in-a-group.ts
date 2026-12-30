import { Effect, Redacted, type Scope } from "effect";

import { lumkinWith } from "./local-workspaces.ts";
import { Control } from "#control/control.ts";
import { Telegram } from "#telegram/telegram.ts";
import { chatting } from "./chatting.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { telegramForApps } from "./connections/telegram-app.ts";
import { setRules, startEmulator } from "./emulator.ts";
import {
  eventually,
  type Home,
  inControl,
  inDatabase,
  type Person,
  second,
  twoPeople,
  using,
} from "./home.ts";
import { calling, says } from "./nooks/chatting.ts";

export const token = "123:fake";
export const username = "lumkin_home_bot";
export const accounts = { sam: 7, noor: 8, guest: 9 };
export const family = -100;
export const club = -200;

export const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

export const lastResult = (person: Person) =>
  inDatabase(person, (database) =>
    String(
      database
        .prepare(
          `select group_concat(part.value ->> 'text', '') as said
          from events, json_each(data -> 'content') as part
          where events.type = 'tool-finished' group by seq order by seq desc limit 1`,
        )
        .get()?.["said"],
    ),
  );

export const inAGroup = <A, E>(
  test: (here: {
    readonly home: Home;
    readonly bot: Effect.Success<ReturnType<typeof startTelegramBot>>;
    readonly chat: ReturnType<typeof chatting>;
    readonly sam: Person;
    readonly theirs: Effect.Success<ReturnType<typeof using>>;
    readonly modelAt: string;
    readonly does: (name: string, input: unknown) => Effect.Effect<string, unknown>;
    readonly allows: Effect.Effect<string, unknown>;
    readonly inChat: (
      account: number,
      code: string,
      group?: number,
    ) => Effect.Effect<string, unknown>;
  }) => Effect.Effect<A, E, Scope.Scope>,
  origin?: string,
  refuses?: Parameters<typeof startTelegramBot>[2],
) =>
  Effect.gen(function* () {
    const bot = yield* startTelegramBot(token, username, refuses);
    const chat = chatting(bot, username);
    const { layer } = telegramForApps(Redacted.make(token));

    yield* twoPeople(
      ([sam, noor], home) =>
        Effect.gen(function* () {
          const model = yield* startEmulator([{ id: "hi", match: {}, reply: [says("Hi.")] }]);
          const mine = yield* using(home, sam);
          const theirs = yield* using(home, noor);
          const url = `${model.url}/v1`;
          const pair = Effect.fnUntraced(function* (page: typeof mine, account: number) {
            const { text } = yield* page.ask("/connections/telegram/pairing", {});
            const before = chat.told(account).length;

            chat.says(
              account,
              `/start ${new URL(JSON.parse(text).link).searchParams.get("start")}`,
            );
            yield* until(() => chat.told(account).length > before);
          });
          let turns = 0;

          yield* mine.ask("/connections/openai", { url, key: "key", model: "a-model" });
          yield* mine.ask("/connections/telegram", { token });
          yield* pair(mine, accounts.sam);
          yield* pair(theirs, accounts.noor);
          yield* inControl(
            home,
            Effect.flatMap(
              Control,
              (control) => control`update members set name = 'Noor' where id = ${second}`,
            ),
          );
          for (const [group, title] of [
            [family, "Family"],
            [club, "Book club"],
          ] as const) {
            chat.adds(accounts.sam, group);
            chat.says(accounts.sam, `@${username} hello`, group, title);
            yield* until(() => chat.told(group).length === 1);
          }

          const answering = (name: string, input: unknown) =>
            setRules(model.url, [
              { id: "did", match: { hasToolResult: true }, reply: [says("Done.")] },
              { id: "does", match: {}, reply: [calling(name, input)] },
            ]);

          return yield* test({
            home,
            bot,
            chat,
            sam,
            theirs,
            modelAt: model.url,
            does: Effect.fnUntraced(function* (name, input) {
              yield* answering(name, input);
              yield* mine.send("Please.");
              yield* mine.settled(++turns);

              return yield* lastResult(sam);
            }),
            allows: Effect.gen(function* () {
              yield* mine.allow;
              yield* mine.settled(++turns);

              return yield* mine.lastAnswer;
            }),
            inChat: Effect.fnUntraced(function* (account, code, group = family) {
              const before = chat.told(group).length;

              yield* answering("codemode", { code });
              chat.says(account, `@${username} please`, group);
              yield* until(() => chat.told(group).length > before);

              return yield* lastResult(sam);
            }),
          });
        }),
      () => lumkinWith({ telegram: Telegram.layerAt(bot.url, layer) }),
      origin,
    );
  }).pipe(Effect.scoped);
