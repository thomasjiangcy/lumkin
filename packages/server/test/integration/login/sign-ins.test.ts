import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { newSession } from "#login/sessions.ts";
import { calls, startEmulator } from "../emulator.ts";
import { inControl, twoPeople, using } from "../home.ts";

const windows =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const cookieOf = (token: string) => `__Host-lumkin_session=${token}`;

it.live("lists and ends only your own sign-ins, and what an ended one hears", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const hers = yield* using(home, ana);
      const his = yield* using(home, ben);
      const laptop = cookieOf(yield* inControl(home, newSession(ana.id, windows)));
      const phone = cookieOf(yield* inControl(home, newSession(ana.id, "Lumkin (iPhone)")));
      const list = (cookie: string) =>
        Effect.map(hers.ask("/sign-ins", undefined, cookie), ({ text }) => JSON.parse(text));
      const end = (path: string, cookie: string) =>
        Effect.map(hers.ask(path, undefined, cookie, "DELETE"), ({ status }) => status);

      const all = yield* list(laptop);
      expect(all).toHaveLength(3);
      expect(all[0]).toMatchObject({
        here: true,
        device: { app: "chrome", system: "windows" },
      });
      expect(all.filter(({ here }: { here: boolean }) => here)).toHaveLength(1);
      expect(JSON.stringify(all)).not.toContain(laptop.split("=")[1]);
      expect(yield* list(his.cookie)).toHaveLength(1);

      const onPhone = all.find(
        ({ device }: { device: { app: string } }) => device.app === "lumkin",
      ).id;
      const updates = yield* Effect.promise(() =>
        fetch(`${home.url}/updates`, { headers: { cookie: phone } }),
      );

      expect(yield* end(`/sign-ins/${onPhone}`, his.cookie)).toBe(404);
      expect(yield* list(phone)).toHaveLength(3);

      expect(yield* end(`/sign-ins/${onPhone}`, laptop)).toBe(204);
      expect((yield* hers.ask("/sign-ins", undefined, phone)).status).toBe(401);
      expect(yield* Effect.promise(() => updates.text())).toContain("listening");
      expect(yield* list(laptop)).toHaveLength(2);

      const others = yield* Effect.promise(() =>
        fetch(`${home.url}/updates`, { headers: { cookie: hers.cookie } }),
      );
      expect(yield* end("/sign-ins", laptop)).toBe(204);
      expect(yield* Effect.promise(() => others.text())).toContain("listening");
      expect(yield* list(laptop)).toHaveLength(1);
      expect((yield* hers.ask("/sign-ins")).status).toBe(401);
      expect(yield* list(his.cookie)).toHaveLength(1);
    }),
  ),
);

it.live("shows the card by asking, and tells Lumkin what's left once it's closed", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const model = yield* startEmulator([
        {
          id: "ask",
          match: { textContains: "Where am I signed in?", hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__show_sign_ins",
              arguments: { message: "Here you go." },
            },
          ],
        },
        { id: "otherwise", reply: [{ type: "text", text: "Done." }] },
      ]);
      const page = yield* using(home, ana);
      const his = yield* using(home, ben);
      yield* inControl(home, newSession(ana.id, windows));

      yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* page.send("Where am I signed in?");
      yield* page.settled(1);
      const [ask] = (yield* page.events).asks;
      expect(ask.kind).toBe("sign-ins");

      const finish = `/threads/main/asks/${ask.toolCallId}/sign-ins`;
      expect((yield* his.ask(finish, {})).status).toBe(404);
      expect((yield* page.ask(finish, {})).status).toBe(204);
      expect((yield* page.settled(2)).asks).toEqual([]);
      expect((yield* page.ask(finish, {})).status).toBe(404);
      expect(JSON.stringify(yield* calls(model.url))).toContain(
        "They're still signed in on: Browser, Chrome on Windows.",
      );
    }),
  ),
);
