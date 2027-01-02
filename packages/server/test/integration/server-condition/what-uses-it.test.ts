import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { calls, startEmulator } from "../emulator.ts";
import { eventually, twoPeople, using } from "../home.ts";

const megabytes = (count: number) => new Uint8Array(count * 1000 ** 2).fill(1);

it.live("says what uses the disk and memory, for everyone together", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const model = yield* startEmulator([
        {
          id: "check",
          times: 1,
          match: { textContains: "What's using the disk?" },
          reply: [{ type: "tool_call", name: "settings__check_server", arguments: {} }],
        },
        { id: "reply", reply: [{ type: "text", text: "Here it is." }] },
      ]);
      const page = yield* using(home, ana);
      const put = (path: string, size: number) => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, megabytes(size));
      };

      put(join(ana.folder, "workspace", "trip", "deep", "er", "plan.bin"), 40);
      put(join(ben.folder, "groups", "one", "plan.bin"), 20);
      put(join(ben.folder, "files", "aa", "photo"), 30);
      put(join(home.root, "nooks", "recipes", "data.db"), 12);
      put(join(home.root, "runtime", "sealed", "temporary", "people", "x", "left"), 25);
      put(join(home.root, "whatsapp", "x", "session.db"), 70);
      symlinkSync("/", join(ana.folder, "workspace", "everything"));

      yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* page.send("What's using the disk?");

      const said = yield* eventually(
        Effect.map(calls(model.url), (made) => JSON.stringify(made)).pipe(
          Effect.filterOrFail((made) => made.includes("What uses the disk:")),
        ),
      );
      const [aboutDisk = ""] = said.split("What uses the most memory:");
      const uses = [...aboutDisk.matchAll(/- ([^:\\]+): (\d+) MB(?=\\)/g)].map(([, kind, size]) => [
        kind,
        Math.round(Number(size) / 10),
      ]);

      expect(uses).toEqual([
        ["Conversations, notes and everything else Lumkin keeps", 7],
        ["Files Lumkin works on", 6],
        ["Files in conversations", 3],
        ["Temporary files, cleared after a week", 3],
        ["Nooks and what's in them", 1],
      ]);
      expect(said).toMatch(/- Everything else on this server: \d/);
      expect(said).not.toContain(ben.id);
      if (process.platform === "linux") {
        expect(said).toMatch(/What uses the most memory:.*- Lumkin itself: [\d.]+ [MG]B/);
      }
    }),
  ),
);
