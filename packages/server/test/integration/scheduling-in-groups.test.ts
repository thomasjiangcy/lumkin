import { expect, it } from "@effect/vitest";
import { Clock, Effect } from "effect";

import { calls, setRules, startEmulator } from "./emulator.ts";
import { eventually, inDatabase, setTo, using } from "./home.ts";
import { accounts, club, family, inAGroup, until, username } from "./in-a-group.ts";
import { calling, says } from "./nooks/chatting.ts";

const reports = (text: string) => [
  { id: "sent", match: { hasToolResult: true }, reply: [says("Done.")] },
  { id: "sends", match: {}, reply: [calling("thread__send_message", { text })] },
];

it.live("runs what someone set up in a group on their own plan, while they're in it", () =>
  inAGroup(({ home, bot, chat, sam, theirs, modelAt }) =>
    Effect.gen(function* () {
      const { url: noors } = yield* startEmulator(reports("From Noor's plan."));
      yield* theirs.ask("/connections/openai", {
        url: `${noors}/v1`,
        key: "key",
        model: "a-model",
      });
      yield* setTo(sam, "locale.time_zone", "Etc/UTC");
      bot.becomesIn(family, accounts.noor, { status: "member" });

      const setUp = Effect.fnUntraced(function* (name: string, group: number) {
        const before = chat.told(group).length;

        yield* setRules(modelAt, [
          { id: "did", match: { hasToolResult: true }, reply: [says("It's set.")] },
          {
            id: "does",
            match: {},
            reply: [
              calling("schedule__create_automation", {
                name,
                instructions: `Say how ${name} looks.`,
                at: "2099-01-01T09:00",
                read_only: true,
              }),
            ],
          },
        ]);
        chat.says(accounts.noor, `@${username} set it up`, group);
        yield* until(() => chat.told(group).length > before);
        yield* setRules(modelAt, reports("From Sam's plan."));
      });
      const comesDue = (name: string) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          inDatabase(sam, (database) =>
            database
              .prepare("update automations set enabled_at = 0, trigger = ? where name = ?")
              .run(JSON.stringify({ kind: "time", start: now - 1000 }), name),
          ),
        );
      const lookedAt = (url: string, name: string) =>
        Effect.map(calls(url), (all) =>
          all.some((call) => JSON.stringify(call).includes(`Say how ${name} looks.`)),
        );

      yield* setUp("the weather", family);
      const before = (yield* calls(modelAt)).length;
      yield* comesDue("the weather");
      yield* until(() => chat.told(family).some((said) => String(said).includes("Noor's plan")));
      expect(yield* lookedAt(noors, "the weather")).toBe(true);
      expect((yield* calls(modelAt)).length).toBe(before);

      yield* setUp("the traffic", club);
      yield* comesDue("the traffic");
      yield* until(() => chat.told(club).some((said) => String(said).includes("Sam's plan")));
      expect(yield* lookedAt(noors, "the traffic")).toBe(false);

      const [toSam, toNoor] = [chat.told(accounts.sam).length, chat.told(accounts.noor).length];
      yield* setUp("the tides", family);
      yield* setRules(noors, [{ id: "signed-out", error: { status: 401, message: "Who?" } }]);
      yield* comesDue("the tides");
      yield* until(() => chat.told(accounts.noor).length > toNoor);
      expect(chat.told(family).at(-1)).toBe("⚠️ the tides didn't finish.");
      expect(chat.told(accounts.noor).at(-1)).toContain("the tides didn't finish in “Family”.");
      expect(chat.told(accounts.sam)).toHaveLength(toSam);

      const refused = (yield* eventually(
        inDatabase(sam, (database) =>
          database.prepare("select data from events where type = 'run-failed'").all(),
        ),
      )).map(({ data }) => JSON.parse(String(data)));
      expect(refused).toMatchObject([{ lent: { by: expect.any(String), error: {} } }]);
      expect(refused[0]).not.toHaveProperty("error");

      const mine = yield* using(home, sam);
      const { text } = yield* mine.ask("/connections");
      expect(text).toContain('"refused":false');
      expect(text).not.toContain('"refused":true');
    }),
  ),
);
