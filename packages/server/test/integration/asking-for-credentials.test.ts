import { assert, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Result, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Ask } from "@lumkin/api";
import { Credentials } from "#credentials/credentials.ts";
import { give } from "#credentials/given.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { listCredentials, requestCredentials } from "#tools/credentials.ts";
import { toListeners } from "#updates.ts";
import { calls, setRules, startEmulator } from "./emulator.ts";
import { inDatabase, type Person, savedBy, twoPeople, using } from "./home.ts";
import { lumkinWith } from "./local-workspaces.ts";
import { inNewDataDirectory, main, ServerDatabase, side } from "./new-database.ts";
import { AsIfSandboxed } from "./sandboxed.ts";

const planner = {
  variable: "PLANNER_TOKEN",
  name: "Planner token",
  addresses: ["planner.example.com"],
} as const;
const rota = { variable: "ROTA_KEY", name: "Rota key", addresses: ["rota.example.com"] };
const reason = "To check Planner against your rota.";
const real = "pl-the-real-one";
const family = "00000000-0000-4000-8000-0000000000fa";
const asksIn = Schema.decodeUnknownSync(Schema.Array(Ask));

const withAsker = <A, E>(
  test: (here: {
    readonly ana: Person;
    readonly page: Effect.Success<ReturnType<typeof using>>;
    readonly asks: (name: string, input?: unknown) => Effect.Effect<string, unknown>;
    readonly card: Effect.Effect<typeof Ask.Type | undefined, unknown>;
    readonly answer: (
      how: string,
      body?: unknown,
    ) => Effect.Effect<{ readonly status: number; readonly said: string }, unknown>;
    readonly modelAt: string;
  }) => Effect.Effect<A, E>,
  workspaces = AsIfSandboxed,
) =>
  twoPeople(
    ([ana], home) =>
      Effect.gen(function* () {
        const model = yield* startEmulator([]);
        const page = yield* using(home, ana);
        let turns = 0;
        const lastSaid = inDatabase(ana, (database) =>
          String(
            database
              .prepare(
                `select coalesce(data ->> 'result', data ->> 'content') as said from events
                  where type in ('tool-finished', 'answered') order by rowid desc limit 1`,
              )
              .get()?.["said"],
          ),
        );
        const card = Effect.map(page.events, ({ asks }) => asksIn(asks).at(-1));

        yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "key" });

        return yield* test({
          ana,
          page,
          card,
          modelAt: model.url,
          asks: Effect.fnUntraced(function* (name, input = {}) {
            yield* setRules(model.url, [
              {
                id: "asks",
                times: 1,
                reply: [{ type: "tool_call", name, arguments: input }],
              },
              { id: "done", reply: [{ type: "text", text: "Done." }] },
            ]);
            yield* page.send("Go on.");
            yield* page.settled(++turns);

            return yield* lastSaid;
          }),
          answer: Effect.fnUntraced(function* (how, body = {}) {
            const open = yield* card;
            const { status } = yield* page.ask(
              `/threads/main/asks/${open?.toolCallId}/${how}`,
              body,
            );

            if (status < 300) {
              yield* page.settled(++turns);
            }
            return { status, said: yield* lastSaid };
          }),
        });
      }),
    () => lumkinWith({ workspaces }),
  );

it.live("asks for everything a script needs at once, and never shows the model what it got", () =>
  withAsker(({ ana, page, asks, answer, card, modelAt }) =>
    Effect.gen(function* () {
      const how = {
        how_to_get: "In Planner, open Settings.",
        page: "https://planner.example.com/settings",
      };

      yield* asks("credentials__request", { reason, credentials: [{ ...planner, ...how }, rota] });
      expect(yield* card).toMatchObject({
        kind: "credentials",
        message: reason,
        credentials: [
          { ...planner, asksFor: "value", help: how.how_to_get, page: how.page },
          { ...rota, asksFor: "value" },
        ],
      });

      const partly = yield* answer("credentials", { values: { PLANNER_TOKEN: real } });
      const unsendable = yield* answer("credentials", {
        values: { PLANNER_TOKEN: real, ROTA_KEY: "two\nlines" },
      });
      expect([partly.status, unsendable.status]).toEqual([422, 422]);
      expect(yield* asks("credentials__list")).toContain("You have none.");

      const given = yield* answer("credentials", {
        values: { PLANNER_TOKEN: ` ${real} `, ROTA_KEY: "rk-the-real-one" },
      });
      expect(given.status).toBe(204);
      expect(given.said).toContain("The owner gave you Planner token. $PLANNER_TOKEN holds");
      expect(given.said).toContain("HTTPS requests to rota.example.com");
      expect(yield* card).toBeUndefined();
      expect(yield* asks("credentials__list")).toContain("Rota key: $ROTA_KEY holds");
      expect(yield* asks("credentials__request", { reason, credentials: [planner] })).toContain(
        "You already have these",
      );

      const shown = [
        JSON.stringify(yield* calls(modelAt)),
        (yield* page.ask("/threads/main/events")).text,
        savedBy(ana.folder),
      ];
      expect(shown.filter((text) => text.includes("the-real-one"))).toEqual([]);
    }),
  ),
);

it.live("sends one to a new address without a paste, and takes a new one when it expires", () =>
  withAsker(({ asks, answer, card }) =>
    Effect.gen(function* () {
      const elsewhere = { ...planner, addresses: [...planner.addresses, "archive.example.com"] };

      yield* asks("credentials__request", { reason, credentials: [planner] });
      yield* answer("credentials", { values: { PLANNER_TOKEN: real } });

      yield* asks("credentials__request", { reason, credentials: [elsewhere] });
      expect(yield* card).toMatchObject({
        credentials: [{ asksFor: "addresses", addresses: ["archive.example.com"] }],
      });
      expect((yield* answer("credentials", { values: {} })).said).toContain(
        "send Planner token to archive.example.com too",
      );
      expect(yield* asks("credentials__list")).toContain(
        "planner.example.com and archive.example.com",
      );

      yield* asks("credentials__request", { reason, credentials: [{ ...planner, replace: true }] });
      expect(yield* card).toMatchObject({ credentials: [{ asksFor: "value" }] });
      expect((yield* answer("decline")).status).toBe(204);

      yield* asks("credentials__remove", { variable: "PLANNER_TOKEN" });
      expect(yield* card).toMatchObject({
        kind: "disconnect",
        from: { kind: "credential", group: null, name: "Planner token" },
      });
      expect((yield* answer("disconnect")).said).toContain("The owner removed Planner token.");
      expect(yield* asks("credentials__list")).toContain("You have none.");
    }),
  ),
);

it.live("doesn't ask where commands run outside a sandbox", () =>
  withAsker(
    ({ asks, card }) =>
      Effect.gen(function* () {
        expect(yield* asks("credentials__request", { reason, credentials: [planner] })).toContain(
          "not in a sandbox",
        );
        expect(yield* card).toBeUndefined();
      }),
    Workspaces.layerLocal,
  ),
);

it.live("keeps what a group asks for to that group", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { keep, list } = yield* Credentials;
    const inGroup = { threadId: side, callId: "call" };
    const run = requestCredentials.run({ reason, credentials: [planner] }, inGroup);

    yield* sql`
      insert into external_threads
        (id, provider, external_id, audience, name, thread_id, workspace_id, created_at)
      values ('chat', 'telegram', '-100', 'shared', 'Family', ${side}, ${family}, 0)
    `;
    yield* keep({ ...planner, group: null }, Redacted.make("mine"));

    const asked = yield* Effect.flip(run);
    assert(asked._tag === "AskOwner");
    const { asking } = asked;
    expect(asking).toMatchObject({ kind: "credentials", group: { id: family, name: "Family" } });

    const { kind, ...detail } = asking;
    yield* sql`
      insert into asks (id, thread_id, tool_call_id, kind, detail, created_at)
      values ('ask', ${side}, 'call', ${kind}, ${JSON.stringify(detail)}, 0)
    `;
    expect(yield* give(main, "call", {})).toBe(false);
    expect(yield* give(side, "call", { PLANNER_TOKEN: Redacted.make("ours") })).toBe(true);
    expect(new Set((yield* list).map(({ group }) => group))).toEqual(new Set([family, null]));

    const listed = (threadId: string) =>
      Effect.map(listCredentials.run({}, { threadId, callId: "call" }), (said) =>
        JSON.stringify(said),
      );
    expect(yield* listed(side)).not.toContain("only for the group");
    expect(yield* listed(main)).toContain(`only for the group Family (${family})`);
    expect(Result.isFailure(yield* Effect.result(run))).toBe(true);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(AsIfSandboxed, inProcess, toListeners, toWorkers).pipe(
        Layer.provideMerge(inNewDataDirectory(ServerDatabase)),
      ),
    ),
  ),
);
