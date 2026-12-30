import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { newKey } from "#machines/keys.ts";
import { calls, setRules, startEmulator } from "./emulator.ts";
import { type Home, inControlFile, type Person, savedBy, twoPeople, using } from "./home.ts";
import { facts, greetAt } from "./machine-client.ts";

const rules = [
  {
    id: "add",
    match: { textContains: "Add my laptop" },
    times: 1,
    reply: [{ type: "tool_call", name: "machines__add", arguments: { message: "Here you go." } }],
  },
  { id: "done", reply: [{ type: "text", text: "Done." }] },
];

const cardOf = Effect.fnUntraced(function* (home: Home, person: Person) {
  const model = yield* startEmulator(rules);
  const page = yield* using(home, person);

  yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
  yield* page.send("Add my laptop.");
  yield* page.settled(1);

  const [{ toolCallId }] = (yield* page.events).asks;
  const { text } = yield* page.ask(`/threads/main/asks/${toolCallId}/join-code`, {});

  return { model, page, code: String(JSON.parse(text).code) };
});

const machinesOf = (home: Home, person: Person) =>
  inControlFile(home, (database) =>
    database
      .prepare(
        "select name, os_version as osVersion, removed_at as removedAt from machines where member_id = ?",
      )
      .all(person.id)
      .map((row) => ({ ...row })),
  );

it.live("takes each computer to the person who added it, and to nobody else", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const greet = (key: string, about: Parameters<typeof greetAt>[2] = {}) =>
        greetAt(home.url.replace("http", "ws"), key, about, home.url);
      const join = (key: string, code: string) =>
        greet(key, { join: { code, hostName: "laptop" } });
      const welcome = { type: "welcome", name: "laptop" };
      const hers = yield* cardOf(home, ana);
      const his = yield* cardOf(home, ben);
      const [herKey, hisKey] = [newKey(), newKey()];

      expect((yield* join(herKey, hers.code)).admission).toEqual(welcome);
      expect((yield* join(herKey, his.code)).admission).toEqual({
        type: "refused",
        reason: "code",
      });
      expect(yield* machinesOf(home, ben)).toEqual([]);
      expect((yield* his.page.events).asks).toMatchObject([{ kind: "machine" }]);

      const joined = yield* join(hisKey, his.code);
      expect(joined.admission).toEqual(welcome);
      expect((yield* his.page.events).asks).toEqual([]);

      const upgraded = { ...facts, osVersion: "Debian 14" };
      const back = yield* greet(hisKey, { facts: upgraded });
      expect(back.admission).toEqual(welcome);
      yield* Effect.forkScoped(joined.answering);
      expect(yield* joined.told).toBe("replaced");
      expect(yield* machinesOf(home, ana)).toEqual([
        { name: "laptop", osVersion: "Debian 13", removedAt: null },
      ]);
      expect(yield* machinesOf(home, ben)).toEqual([
        { name: "laptop", osVersion: "Debian 14", removedAt: null },
      ]);

      yield* inControlFile(home, (database) =>
        database.prepare("update machines set removed_at = 1 where member_id = ?").run(ben.id),
      );
      expect((yield* greet(hisKey)).admission).toEqual({ type: "refused", reason: "removed" });
      expect((yield* greet(herKey)).admission).toEqual(welcome);
      expect((yield* greet(newKey())).admission).toEqual({ type: "refused", reason: "unknown" });

      expect(savedBy(home.root)).not.toContain(hers.code);
    }).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor)),
  ),
);

it.live("lets everyone here use a computer its owner shared, while it's connected", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const hers = yield* cardOf(home, ana);
      const his = yield* cardOf(home, ben);
      const { answering } = yield* greetAt(
        home.url.replace("http", "ws"),
        newKey(),
        { join: { code: hers.code, hostName: "laptop" } },
        home.url,
      );
      yield* Effect.forkScoped(answering);
      yield* hers.page.settled(2);

      const [{ id } = { id: "" }] = yield* inControlFile(home, (database) =>
        database.prepare("select id from machines").all(),
      );
      const uses = (tool: string, input: unknown) => [
        {
          id: "use",
          match: { textContains: "Go on.", hasToolResult: false },
          times: 1,
          reply: [{ type: "tool_call", name: tool, arguments: input }],
        },
        { id: "done", reply: [{ type: "text", text: "Done." }] },
      ];
      const heardBy = ({ model }: typeof his) => Effect.map(calls(model.url), JSON.stringify);

      yield* setRules(hers.model.url, uses("machines__share", { id, with: "everyone" }));
      yield* hers.page.send("Go on.");
      yield* hers.page.settled(3);
      expect(yield* heardBy(hers)).toContain("Everyone with a Lumkin here can use laptop now.");

      yield* setRules(his.model.url, uses("machines__list", {}));
      yield* his.page.send("Go on.");
      yield* his.page.settled(2);
      expect(yield* heardBy(his)).toContain(
        `${String(id)}: laptop of whoever set up this Lumkin, online, shared with the owner, `,
      );
    }).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor)),
  ),
);
