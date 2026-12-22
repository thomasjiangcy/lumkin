import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { calls, startEmulator } from "./emulator.ts";
import { addMember, eventually, type Person, savedBy, third, twoPeople, using } from "./home.ts";

it.live(
  "keeps two people apart who use one Lumkin at once",
  () =>
    twoPeople(([first, second], home) =>
      Effect.gen(function* () {
        const live = Effect.fnUntraced(function* (me: Person, them: Person) {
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
                      command: `echo ${me.word} > mine.txt; cat ${them.folder}/workspace/mine.txt ${them.folder}/lumkin.db; ls`,
                    },
                  },
                ],
              },
              { id: "reply", reply: [{ type: "text", text: `Noted, ${me.word}.` }] },
            ],
            2,
          );
          const page = yield* using(home, me);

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
          const asked = (yield* page.events).events[0].id;
          const thread = JSON.parse((yield* page.ask("/threads", { parentEventId: asked })).text);

          return { me, page, file, model, asked, thread };
        });
        const both = yield* Effect.all([live(first, second), live(second, first)], {
          concurrency: "unbounded",
        });

        for (const [index, { me, page, file, model, asked, thread }] of both.entries()) {
          const other = both[1 - index] ?? both[0];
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
            expect(text.replaceAll(other.me.folder, "").includes(other.me.word)).toBe(false);
          }
          const kept = readdirSync(join(me.folder, "files"), {
            recursive: true,
            encoding: "utf8",
          });

          expect(kept.some((name) => name.endsWith(file.hash))).toBe(true);
          expect(kept.some((name) => name.endsWith(other.file.hash))).toBe(false);
          expect((yield* page.ask(`/threads/${thread.id}/events`)).status).toBe(200);
          expect((yield* page.ask(`/threads/main/messages/${asked}`)).status).toBe(200);
          expect(
            yield* Effect.forEach(
              [
                `/files/${other.file.hash}`,
                `/threads/${other.thread.id}/events`,
                `/threads/main/messages/${other.asked}`,
              ],
              (path) => Effect.map(page.ask(path), ({ status }) => status),
            ),
          ).toEqual([404, 404, 404]);
        }
      }),
    ),
  40_000,
);

it.live(
  "stops only the turn of the person who asked",
  () =>
    twoPeople((people, home) =>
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
          const page = yield* using(home, person);

          yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });

          return page;
        });
        const how = (page: Effect.Success<ReturnType<typeof using>>) =>
          Effect.map(page.settled(1), ({ events }) => events.at(-1).data);
        const mine = yield* connected(people[0]);
        const hers = yield* connected(people[1]);

        yield* Effect.all([mine.send("Wait."), hers.send("Wait.")]);
        yield* Effect.forEach(people, ({ folder }) =>
          eventually(Effect.try(() => statSync(join(folder, "workspace/going")))),
        );
        expect((yield* mine.ask("/threads/main/stop", {})).status).toBe(204);
        expect(yield* how(mine)).toEqual({ reason: "stopped" });
        expect(yield* how(hers)).toEqual({ reason: "done" });
      }),
    ),
  40_000,
);

it.live("opens a person's Lumkin when they first come, and nobody's for a stranger", () =>
  twoPeople((people, home) =>
    Effect.gen(function* () {
      const opened = () => readdirSync(join(home.root, "people")).toSorted();
      const ids = people.map(({ id }) => id);
      const late = { id: third, word: "quince", folder: join(home.root, "people", third) };

      yield* addMember(home, late.id);
      const page = yield* using(home, late);
      const as = (cookie: string) =>
        Effect.map(
          Effect.all([
            page.ask("/threads/main/events", undefined, cookie),
            page.ask("/threads/main/messages", { content: [] }, cookie),
            page.ask("/updates", undefined, cookie),
            page.ask("/nowhere", undefined, cookie),
          ]),
          (answers) => answers.map(({ status }) => status),
        );

      expect(yield* as("")).toEqual([401, 401, 401, 401]);
      expect(yield* as("__Host-lumkin_session=made-up")).toEqual([401, 401, 401, 401]);
      expect(opened()).toEqual(ids.toSorted());

      const first = yield* Effect.all([page.events, page.events, page.events], {
        concurrency: "unbounded",
      });
      expect(first.map(({ events }) => events)).toEqual([[], [], []]);
      expect(opened()).toEqual([...ids, third].toSorted());
      expect((yield* page.send("Hi.")).status).toBe(202);
      expect((yield* page.events).waiting).toHaveLength(1);
      expect((yield* page.ask("/nowhere")).status).toBe(404);
    }),
  ),
);
