import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { setRules } from "./emulator.ts";
import { eventually } from "./home.ts";
import { accounts, family, inAGroup, lastResult, until, username } from "./in-a-group.ts";
import { calling, says } from "./nooks/chatting.ts";

it.live("sends a poll to a group on Telegram and reads its votes", () =>
  inAGroup(({ chat, sam, modelAt }) =>
    Effect.gen(function* () {
      const asks = Effect.fnUntraced(function* (name: string, input: unknown) {
        const before = chat.told(family).length;

        yield* setRules(modelAt, [
          { id: "did", match: { hasToolResult: true }, reply: [says("Done.")] },
          { id: "does", match: {}, reply: [calling(name, input)] },
        ]);
        chat.says(accounts.sam, `@${username} please`, family);
        yield* until(() => chat.told(family).length > before);
        return yield* lastResult(sam);
      });
      const read = asks("thread__read_polls", {});

      expect(yield* read).toBe("There are no polls or events with answers here.");
      expect(
        yield* asks("thread__send_poll", { question: "When?", options: ["Now", "Now"] }),
      ).toContain("Two of the options are the same.");

      const poll = { question: "Which day?", options: ["Friday", "Sunday"] };
      expect(yield* asks("thread__send_poll", poll)).toBe(
        'Sent a poll: "Which day?" with the options "Friday", "Sunday".',
      );
      expect(chat.did("sendPoll").map(({ body }) => body)).toMatchObject([
        {
          chat_id: family,
          question: "Which day?",
          options: [{ text: "Friday" }, { text: "Sunday" }],
          is_anonymous: false,
          allows_multiple_answers: false,
        },
      ]);

      const id = chat.lastSent() - 1;
      chat.votes(accounts.sam, id, 0);
      chat.votes(accounts.guest, id, 1);
      chat.votes(accounts.sam, id, 1);
      chat.votes(accounts.guest, 999, 0);
      yield* eventually(
        Effect.filterOrFail(read, (said) => said.includes('- "Friday": nobody\n- "Sunday": 2 (')),
      );
      expect(yield* read).toContain('"Person 7"');

      chat.votes(accounts.sam, id);
      yield* eventually(
        Effect.filterOrFail(read, (said) => said.includes('- "Sunday": 1 ("Person 9")')),
      );
    }),
  ),
);
