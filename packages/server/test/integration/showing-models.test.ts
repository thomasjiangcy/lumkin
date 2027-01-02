import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { calls, startEmulator } from "./emulator.ts";
import { twoPeople, using } from "./home.ts";

it.live("shows the card by asking, and tells Lumkin what was chosen in it", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const model = yield* startEmulator([
        { id: "gone", match: { model: "gpt-gone" }, error: { status: 404, message: "No." } },
        {
          id: "ask",
          match: { textContains: "Which models can I use?", hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__show_models",
              arguments: { message: "Here you go." },
            },
          ],
        },
        { id: "otherwise", reply: [{ type: "text", text: "Done." }] },
      ]);
      const page = yield* using(home, ana);
      const his = yield* using(home, ben);

      yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* page.send("Which models can I use?");
      yield* page.settled(1);
      const [ask] = (yield* page.events).asks;
      expect(ask.kind).toBe("models");

      const choice = {
        provider: "openai_api",
        name: "gpt-6-luna",
        effort: "high",
        asked: { thread: "main", toolCallId: ask.toolCallId },
      };
      expect((yield* his.ask("/models/main", choice)).status).toBe(404);
      expect((yield* page.ask("/models/main", { ...choice, name: "gpt-gone" })).status).toBe(422);
      expect((yield* page.events).asks).toHaveLength(1);

      expect((yield* page.ask("/models/main", choice)).status).toBe(204);
      expect((yield* page.settled(2)).asks).toEqual([]);
      expect((yield* page.ask("/models/main", choice)).status).toBe(404);

      const last = (yield* calls(model.url)).at(-1);
      expect(last).toMatchObject({ model: "gpt-6-luna" });
      expect(JSON.stringify(last)).toContain(
        "The owner chose gpt-6-luna on their OpenAI API for you to think with, at high effort.",
      );
    }),
  ),
);
