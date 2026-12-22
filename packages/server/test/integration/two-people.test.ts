import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, FileSystem, Layer, Schedule, type Scope } from "effect";

import { ownerMember } from "#control/member-folder.ts";
import { Lumkin } from "#cli/serve.ts";
import { Control } from "#control/control.ts";
import { newSession } from "#login/sessions.ts";
import { freePort } from "../system/lumkin.ts";
import { calls, startEmulator } from "./emulator.ts";

interface Person {
  readonly word: string;
  readonly folder: string;
  readonly port: number;
}

const configOf = ({ folder, port }: Person) =>
  ConfigProvider.layerAdd(
    ConfigProvider.fromUnknown({
      LUMKIN_DATA_DIR: folder,
      LUMKIN_PORT: String(port),
      LUMKIN_URL: `http://localhost:${port}`,
    }),
    { asPrimary: true },
  );

const eventually = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry(Schedule.spaced(Duration.millis(50))),
    Effect.timeout(Duration.seconds(20)),
  );

const savedBy = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, "latin1"))
    .join("\n");

const dataOf = ({ folder }: Person) =>
  join(folder, "people", readdirSync(join(folder, "people"))[0] ?? "");

const using = Effect.fnUntraced(function* (person: Person) {
  const url = `http://localhost:${person.port}`;
  const token = yield* Effect.flatMap(ownerMember, newSession).pipe(
    Effect.provide(Layer.fresh(Control.layer).pipe(Layer.provide(configOf(person)))),
  );
  const cookie = `__Host-lumkin_session=${token}`;
  const ask = (path: string, body?: unknown, as = cookie) =>
    Effect.promise(async () => {
      const response = await fetch(`${url}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie: as, origin: url, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

      return { status: response.status, text: await response.text() };
    });

  const events = Effect.map(ask("/threads/main/events"), ({ text }) => JSON.parse(text));

  return {
    ask,
    cookie,
    events,
    send: (text: string) => ask("/threads/main/messages", { content: [{ type: "text", text }] }),
    upload: (text: string) =>
      Effect.promise(async () => {
        const response = await fetch(`${url}/files`, {
          method: "POST",
          headers: { cookie, origin: url, "content-type": "text/plain" },
          body: text,
        });

        return JSON.parse(await response.text());
      }),
    settled: (turns: number) =>
      events.pipe(
        Effect.filterOrFail(
          ({ events, waiting }) =>
            waiting.length === 0 &&
            events.filter(({ type }: { type: string }) => type === "turn-finished").length >=
              turns &&
            events.at(-1).type === "turn-finished",
        ),
        eventually,
      ),
  };
});

const twoPeople = <A, E>(
  test: (
    people: readonly [Person, Person],
    open: (person: Person) => Effect.Effect<unknown, unknown, Scope.Scope>,
  ) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const people = [
      { word: "apricot", folder: join(root, "1"), port: yield* freePort },
      { word: "walnut", folder: join(root, "2"), port: yield* freePort },
    ] as const;
    const alreadyBuilt = yield* Layer.makeMemoMap;
    const open = (person: Person) =>
      Effect.flatMap(Effect.scope, (scope) =>
        Layer.buildWithMemoMap(
          Layer.fresh(Lumkin).pipe(Layer.provide(configOf(person))),
          alreadyBuilt,
          scope,
        ),
      );

    return yield* test(people, open);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live(
  "keeps two people apart who use one program at once",
  () =>
    twoPeople(([first, second], open) =>
      Effect.gen(function* () {
        const live = Effect.fnUntraced(function* (me: Person, them: Person) {
          yield* open(me);
          const model = yield* startEmulator(
            [
              {
                id: "act",
                match: { textContains: "Look around", hasToolResult: false },
                reply: [
                  {
                    type: "tool_call",
                    name: "shell",
                    arguments: {
                      command: `echo ${me.word} > mine.txt; cat ${them.folder}/people/*/workspace/mine.txt ${them.folder}/people/*/lumkin.db; ls`,
                    },
                  },
                ],
              },
              { id: "reply", reply: [{ type: "text", text: `Noted, ${me.word}.` }] },
            ],
            2,
          );
          const page = yield* using(me);

          yield* page.ask("/connections/openai", {
            url: `${model.url}/v1`,
            key: `key-of-${me.word}`,
            model: `model-of-${me.word}`,
          });
          const file = yield* page.upload(`A file about ${me.word}.`);
          for (let turn = 1; turn <= 6; turn++) {
            yield* page.send(turn === 3 ? `Look around, ${me.word}.` : `Hi ${turn}, ${me.word}.`);
            yield* page.settled(turn);
          }

          return { me, them, page, file, model };
        });
        const both = yield* Effect.all([live(first, second), live(second, first)], {
          concurrency: "unbounded",
        });
        const [mine, hers] = yield* Effect.all([both[0].page.events, both[1].page.events]);

        const orderOf = ({ events }: typeof mine) => events.map(({ seq }: { seq: number }) => seq);

        expect(orderOf(mine)).toEqual(orderOf(hers));

        for (const [index, { me, them, page, file, model }] of both.entries()) {
          const other = both[1 - index];
          const shown = yield* Effect.forEach(
            ["/threads/main/events", "/connections", "/settings", "/files/" + file.hash],
            (path) => page.ask(path),
          );
          const everything = {
            shown: shown.map(({ text }) => text).join("\n"),
            sent: JSON.stringify(yield* calls(model.url)),
            saved: savedBy(me.folder),
          };

          for (const text of Object.values(everything)) {
            expect(text).toContain(me.word);
            expect(text.replaceAll(them.folder, "").includes(them.word)).toBe(false);
          }
          const kept = readdirSync(join(dataOf(me), "files"), {
            recursive: true,
            encoding: "utf8",
          });

          expect(kept.some((name) => name.endsWith(file.hash))).toBe(true);
          expect(kept.some((name) => name.endsWith(other?.file.hash))).toBe(false);
          expect((yield* page.ask(`/files/${other?.file.hash}`)).status).toBe(404);
          expect(
            (yield* page.ask("/threads/main/events", undefined, other?.page.cookie)).status,
          ).toBe(401);
        }
      }),
    ),
  40_000,
);

it.live(
  "stops only the turn of the person who asked, and closes only their Lumkin",
  () =>
    twoPeople(([first, second], open) =>
      Effect.gen(function* () {
        const model = yield* startEmulator([
          {
            id: "wait",
            match: { textContains: "Wait", hasToolResult: false },
            reply: [
              { type: "tool_call", name: "shell", arguments: { command: "touch going; sleep 2" } },
            ],
          },
          { id: "reply", reply: [{ type: "text", text: "Done." }] },
        ]);
        const connected = Effect.fnUntraced(function* (person: Person) {
          yield* open(person);
          const page = yield* using(person);

          yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });

          return page;
        });
        const how = (page: Effect.Success<ReturnType<typeof using>>) =>
          Effect.map(page.settled(1), ({ events }) => events.at(-1).data);
        const hers = yield* connected(second);

        yield* Effect.gen(function* () {
          const mine = yield* connected(first);

          yield* Effect.all([mine.send("Wait."), hers.send("Wait.")]);
          yield* Effect.forEach([first, second], (person) =>
            eventually(Effect.try(() => statSync(join(dataOf(person), "workspace/going")))),
          );
          expect((yield* mine.ask("/threads/main/stop", {})).status).toBe(204);
          expect(yield* how(mine)).toEqual({ reason: "stopped" });
          expect(yield* how(hers)).toEqual({ reason: "done" });
        }).pipe(Effect.scoped);

        yield* hers.send("Still there?");
        expect((yield* hers.settled(2)).events.at(-1).data).toEqual({ reason: "done" });

        yield* open(first);
        const again = yield* using(first);
        expect((yield* again.events).events.at(-1).data).toEqual({ reason: "stopped" });
      }),
    ),
  40_000,
);
