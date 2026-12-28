import { join as joinPath } from "node:path";

import { expect, it } from "@effect/vitest";
import { Clock, Effect } from "effect";

import { Control } from "#control/control.ts";
import { calls, setRules, startEmulator } from "./emulator.ts";
import { type Home, inControl, inDatabase, type Person, twoPeople, using } from "./home.ts";
import { newPasskey } from "./login/passkey.ts";

const otherwise = { id: "otherwise", reply: [{ type: "text", text: "Done." }] };

const says = (id: string, words: string, name: string, args: Record<string, unknown>) => ({
  id,
  times: 1,
  match: { textContains: words },
  reply: [{ type: "tool_call", name, arguments: args }],
});

const inviting = (name: string) => [
  says("invite", `Invite ${name}.`, "settings__invite_person", { name, message: "Here you go." }),
  otherwise,
];

const connected = Effect.fnUntraced(function* (
  home: Home,
  person: Person,
  rules: ReadonlyArray<unknown>,
  words: string,
) {
  const model = yield* startEmulator(rules);
  const page = yield* using(home, person);

  yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
  yield* page.send(words);
  yield* page.settled(1);

  return { model, page };
});

type Page = Effect.Success<ReturnType<typeof using>>;

const askOn = (page: Page) =>
  Effect.map(page.events, ({ asks }) =>
    asks.find(({ kind }: { kind: string }) => kind === "invite"),
  );

const linkOn = Effect.fnUntraced(function* (page: Page) {
  const { toolCallId } = yield* askOn(page);
  const { status, text } = yield* page.ask(`/threads/main/asks/${toolCallId}/invite-link`, {});

  expect(status).toBe(200);
  const { url, expiresAt } = JSON.parse(text);

  return { url: new URL(url), token: new URL(url).hash.slice(1), expiresAt, toolCallId };
});

const join = Effect.fnUntraced(function* (page: Page, home: Home, token: string) {
  const options = yield* page.ask("/setup/options", { token }, "");

  if (options.status !== 200) {
    return { status: options.status, cookie: "", user: undefined };
  }
  const { challenge, user } = JSON.parse(options.text);
  const joined = yield* page.ask(
    "/setup",
    { token, response: newPasskey(home.url).register(challenge), timeZone: "Asia/Tokyo" },
    "",
  );

  return { status: joined.status, cookie: joined.cookie, user };
});

const week = 7 * 24 * 60 * 60 * 1000;

it.live("gives whoever opens an invite a Lumkin of their own, once, and says they joined", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { model, page } = yield* connected(home, ana, inviting("Cleo"), "Invite Cleo.");
      const { url, token, expiresAt } = yield* linkOn(page);
      const now = yield* Clock.currentTimeMillis;

      expect(url.origin + url.pathname).toBe(`${home.url}/invite`);
      expect(expiresAt - now).toBeGreaterThan(week - 60_000);
      expect(expiresAt - now).toBeLessThanOrEqual(week);
      const again = yield* Effect.all([linkOn(page), linkOn(page)], { concurrency: 2 });
      expect(again.map((link) => link.token)).toEqual([token, token]);
      expect(
        JSON.stringify(
          yield* inControl(
            home,
            Effect.flatMap(Control, (control) => control`select * from invites`),
          ),
        ),
      ).not.toContain(token);
      expect((yield* page.ask("/invite", undefined, "")).status).toBe(200);

      yield* setRules(model.url, [
        { id: "joined", reply: [{ type: "text", text: "Cleo is here." }] },
      ]);
      const { status, cookie, user } = yield* join(page, home, token);

      expect(status).toBe(204);
      expect(user.name).toBe("Cleo");
      const hers = yield* page.ask("/threads/main/events", undefined, cookie);
      expect(hers.status).toBe(200);
      expect(JSON.parse(hers.text)).toMatchObject({ events: [], waiting: [], asks: [] });

      const told = yield* page.settled(2);
      expect(told.asks).toEqual([]);
      expect(
        told.events.find(({ type }: { type: string }) => type === "answered").data,
      ).toMatchObject({ answer: "connected", connected: { kind: "invite", name: "Cleo" } });
      const sent = JSON.stringify(yield* calls(model.url));
      expect(sent).toContain("Cleo joined, and has a Lumkin of their own here.");
      expect(sent).not.toContain(token);

      expect((yield* join(page, home, token)).status).toBe(403);
      const members = yield* inControl(
        home,
        Effect.flatMap(
          Control,
          (control) =>
            control<{
              id: string;
              name: string;
            }>`select id, name from members where name is not null`,
        ),
      );
      expect(members).toEqual([{ id: expect.any(String), name: "Cleo" }]);
      const id = members[0]?.id ?? "";
      const [zone] = yield* inDatabase(
        { id, word: "", folder: joinPath(home.root, "people", id) },
        (database) =>
          database.prepare("select value from settings where key = 'locale.time_zone'").all(),
      );
      expect(zone).toEqual({ value: '"Asia/Tokyo"' });
    }),
  ),
);

it.live("stops an invite that's cancelled or a week old, and makes a new link for an old one", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { model, page } = yield* connected(home, ana, inviting("Cleo"), "Invite Cleo.");
      const old = yield* linkOn(page);

      yield* inControl(
        home,
        Effect.flatMap(Control, (control) => control`update invites set expires_at = 1`),
      );
      expect((yield* join(page, home, old.token)).status).toBe(403);
      const next = yield* linkOn(page);
      expect(next.token).not.toBe(old.token);

      yield* setRules(model.url, [otherwise]);
      yield* page.ask(`/threads/main/asks/${next.toolCallId}/decline`, {});
      expect((yield* join(page, home, next.token)).status).toBe(403);
      expect(
        (yield* page.ask(`/threads/main/asks/${next.toolCallId}/invite-link`, {})).status,
      ).toBe(404);
    }),
  ),
);

it.live("stops an invite when the owner tells Lumkin to cancel it", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { model, page } = yield* connected(home, ana, inviting("Cleo"), "Invite Cleo.");
      const { token } = yield* linkOn(page);

      yield* setRules(model.url, [
        says("cancel", "Cancel it.", "thread__close_card", {}),
        otherwise,
      ]);
      yield* page.send("Cancel it.");

      expect((yield* page.settled(2)).asks).toEqual([]);
      expect((yield* join(page, home, token)).status).toBe(403);
    }),
  ),
);

it.live("lets only whoever runs Lumkin invite", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const hers = yield* connected(home, ana, inviting("Cleo"), "Invite Cleo.");
      const his = yield* connected(
        home,
        ben,
        [
          says("model", "Connect a model.", "settings__connect", {
            service: "model",
            message: "Connect one?",
          }),
          otherwise,
        ],
        "Connect a model.",
      );
      const [toHer] = yield* calls(hers.model.url);
      const [toHim] = yield* calls(his.model.url);

      expect(toHer.tools).toContain("settings__invite_person");
      expect(toHim.tools).not.toContain("settings__invite_person");

      yield* inDatabase(ben, (database) =>
        database.exec(`update asks set kind = 'invite', detail = '{"name":"Cleo"}'`),
      );
      const { toolCallId } = yield* askOn(his.page);
      const refused = yield* his.page.ask(`/threads/main/asks/${toolCallId}/invite-link`, {});

      expect(refused.status).toBe(404);
    }),
  ),
);
