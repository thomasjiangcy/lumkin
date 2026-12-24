import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { eventually, twoPeople, using } from "../home.ts";
import { calls, startEmulator } from "../emulator.ts";
import { startBreakableObjectStore } from "./object-store.ts";

const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const sends = (when: string, files: ReadonlyArray<string>) => ({
  id: when,
  times: 1,
  match: { textContains: when },
  reply: [{ type: "tool_call", name: "thread__send_files", arguments: { files } }],
});

for (const place of ["server", "bucket"]) {
  it.live(`sends files Lumkin made, kept as they were, with files on the ${place}`, () =>
    Effect.gen(function* () {
      const store = yield* startBreakableObjectStore;
      const model = yield* startEmulator([
        sends("Make a list", ["lists/packing.csv", "shibuya.txt", "lists/packing.csv"]),
        sends("Send the other", ["shibuya.txt", "missing.pdf"]),
        sends("Try again", ["new.txt"]),
        { id: "reply", reply: [{ type: "text", text: "Here you go." }] },
      ]);

      yield* twoPeople(([ana, ben], home) =>
        Effect.gen(function* () {
          const hers = yield* using(home, ana);
          const his = yield* using(home, ben);
          const workspace = join(ana.folder, "workspace");
          const finished = Effect.map(hers.events, ({ events }) =>
            events.filter(({ type }: { type: string }) => type === "tool-finished"),
          );
          let turns = 0;
          const say = (text: string) =>
            Effect.andThen(
              hers.ask("/threads/main/messages", { content: [{ type: "text", text }] }),
              hers.settled(++turns),
            );

          yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
          if (place === "bucket") {
            yield* hers.ask("/connections/files/bucket", {
              address: store.address,
              name: "family",
              region: "us-east-1",
              keyId: "test-key",
              key: "test-secret",
            });
            yield* eventually(
              Effect.flatMap(hers.ask("/connections/files"), ({ text }) =>
                Effect.try(() =>
                  expect(JSON.parse(text)).toMatchObject({
                    _tag: "Kept",
                    place: { kind: "bucket" },
                  }),
                ),
              ),
            );
          }
          mkdirSync(join(workspace, "lists"), { recursive: true });
          writeFileSync(join(workspace, "lists/packing.csv"), "socks,3");
          writeFileSync(join(workspace, "shibuya.txt"), picture);
          writeFileSync(join(workspace, "new.txt"), "New words");

          yield* say("Make a list");
          const [first] = yield* finished;
          const [list, photo] = first.data.sent;

          expect(first.data).toMatchObject({
            isError: false,
            sent: [
              { type: "file", name: "packing.csv", mediaType: "text/csv", size: 7 },
              { type: "file", name: "shibuya.txt", mediaType: "image/png", size: picture.length },
            ],
          });
          expect(first.data.sent).toHaveLength(2);

          writeFileSync(join(workspace, "lists/packing.csv"), "socks,4");
          expect(yield* hers.ask(`/files/${list.hash}`)).toMatchObject({
            status: 200,
            text: "socks,3",
          });
          expect((yield* hers.ask(`/files/${photo.hash}`)).status).toBe(200);
          expect((yield* his.ask(`/files/${list.hash}`)).status).toBe(404);

          yield* say("Send the other");
          expect(yield* finished).toHaveLength(1);
          const asked = JSON.stringify(yield* calls(model.url));
          expect(asked).toContain(
            `use: attachments/${list.hash.slice(0, 8)}/packing.csv, attachments/${photo.hash.slice(0, 8)}/shibuya.txt`,
          );
          expect(asked).toContain("Nothing was sent. missing.pdf doesn't exist.");
          expect(asked).not.toContain("image/png");

          if (place === "bucket") {
            store.breaks.when = ({ method }) => method === "PUT" || method === "POST";
            yield* say("Try again");
            expect(yield* finished).toHaveLength(1);
            expect(JSON.stringify(yield* calls(model.url))).toContain(
              "Nothing was sent. The place files are kept in can't be reached right now.",
            );
          }
        }),
      );
    }).pipe(Effect.scoped),
  );
}
