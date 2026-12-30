import { isDeepStrictEqual } from "node:util";

import { expect, it } from "@effect/vitest";
import { Duration, Effect } from "effect";

import { calls, setRules } from "./emulator.ts";
import { eventually, inDatabase, type Person } from "./home.ts";
import { accounts, family, inAGroup, lastResult, until, username } from "./in-a-group.ts";
import { calling, says } from "./nooks/chatting.ts";

const aMoment = Effect.sleep(Duration.millis(300));

const reactionsIn = (person: Person) =>
  inDatabase(person, (database) =>
    database
      .prepare("select data ->> 'reaction' as reaction from events where type = 'reacted'")
      .all()
      .map(({ reaction }) => reaction),
  );

const areKept = (person: Person, reactions: ReadonlyArray<string | null>) =>
  eventually(
    Effect.filterOrFail(reactionsIn(person), (kept) => isDeepStrictEqual(kept, reactions)),
  );

it.live("goes ahead on a reaction to its question, for whoever reacted", () =>
  inAGroup(({ chat, sam, modelAt }) =>
    Effect.gen(function* () {
      const asked = `Shall I look at the weather each day?`;

      yield* setRules(modelAt, [
        { id: "did", match: { hasToolResult: true }, reply: [says("It's set.")] },
        {
          id: "does",
          match: { textContains: "</reaction>" },
          reply: [
            calling("schedule__create_automation", {
              name: "Weather",
              instructions: "Say how the weather looks.",
              at: "2099-01-01T09:00",
              read_only: true,
            }),
          ],
        },
        { id: "asks", match: {}, reply: [says(asked)] },
      ]);
      chat.says(accounts.sam, `@${username} the weather?`, family);
      yield* until(() => chat.told(family).at(-1) === asked);
      const question = chat.lastSent();
      const before = (yield* calls(modelAt)).length;

      yield* aMoment;
      chat.reacts(accounts.sam, question, undefined, family);
      yield* areKept(sam, [null]);
      yield* aMoment;
      expect((yield* calls(modelAt)).length).toBe(before);

      chat.reacts(accounts.guest, question, "👍", family);
      yield* until(() => chat.told(family).at(-1) === "It's set.");
      yield* areKept(sam, [null, "👍"]);

      const heard = JSON.stringify(yield* calls(modelAt));
      expect(heard).toContain("They took their reaction back.");
      expect(heard).toContain('from=\\"Person 9\\"');
      expect(heard).toContain(`<replied_to>\\n${asked}\\n</replied_to>`);
      expect(heard).toContain("👍\\n</reaction>");

      expect(yield* lastResult(sam)).toContain("whoever asked doesn't");
    }),
  ),
);

it.live("keeps a reaction to anything else for later, without a reply", () =>
  inAGroup(({ chat, sam, modelAt }) =>
    Effect.gen(function* () {
      const before = (yield* calls(modelAt)).length;

      chat.reacts(accounts.sam, chat.lastSent(), "❤", accounts.guest);
      chat.reacts(accounts.sam, 999, "❤", family);
      yield* setRules(modelAt, [{ id: "ok", match: {}, reply: [says("Booked.")] }]);
      chat.says(accounts.sam, `@${username} book it`, family);
      yield* until(() => chat.told(family).at(-1) === "Booked.");
      chat.reacts(accounts.sam, chat.lastSent(), "🎉", family);
      yield* areKept(sam, ["🎉"]);
      yield* aMoment;
      expect((yield* calls(modelAt)).length).toBe(before + 1);
    }),
  ),
);

it.live("reacts to a message on Telegram instead of replying", () =>
  inAGroup(({ chat, sam, modelAt }) =>
    Effect.gen(function* () {
      const told = chat.told(accounts.sam).length;

      yield* setRules(modelAt, [{ id: "ok", match: {}, reply: [says("Done.")] }]);
      chat.says(accounts.sam, "Book it");
      yield* until(() => chat.told(accounts.sam).length === told + 1);
      const [asked] = yield* inDatabase(sam, (database) =>
        database.prepare("select max(seq) as seq from events where type = 'input'").all(),
      );

      yield* setRules(modelAt, [
        {
          id: "reacts",
          match: {},
          reply: [calling("thread__react", { messageId: asked?.["seq"], reaction: "❤️" })],
        },
      ]);
      chat.says(accounts.sam, "Thanks!");
      yield* until(() => chat.did("setMessageReaction").length === 1);
      yield* aMoment;
      expect(chat.did("setMessageReaction")[0]?.body).toMatchObject({
        chat_id: accounts.sam,
        reaction: [{ type: "emoji", emoji: "❤" }],
      });
      expect(chat.told(accounts.sam)).toHaveLength(told + 1);
    }),
  ),
);
