import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Duration, Effect, Exit } from "effect";

import { Environment, readAll, run } from "#environment/environment.ts";
import { readEvents } from "#thread/events.ts";
import { kindOf } from "#thread/kind.ts";
import { record, workIn } from "#work/changes.ts";
import { allPieces, goBack, historyOf, readPiece, say, startPiece } from "#work/pieces.ts";
import { placeOf, workspaceOf } from "#work/workspace.ts";
import { calls } from "./emulator.ts";
import { calling, says, withLumkin } from "./nooks/chatting.ts";
import { soon } from "./waiting.ts";

const drawing = {
  look: "sketch",
  shows: "screen",
  html: '<h2 id="title">Trips</h2><p id="next">Lisbon</p>',
  css: "h2 { color: var(--ink); }",
  changed: [],
  did: "Drew the list",
};

const first = (textContains: string, ...reply: ReadonlyArray<unknown>) => ({
  id: textContains,
  match: { textContains, hasToolResult: false },
  reply,
});

const then = (text: string) => ({
  id: "after",
  match: { hasToolResult: true },
  reply: [says(text)],
});

const finished = (piece: string) =>
  readPiece(piece).pipe(
    Effect.filterOrFail(({ working, reply, failed }) => !working && (reply !== null || failed)),
    soon,
  );

const starting = (words: string) => Effect.tap(startPiece(), (piece) => say(piece, words));

const results = (piece: string) =>
  Effect.map(readEvents(piece), (events) =>
    events.flatMap((event) =>
      event.type === "tool-finished"
        ? event.data.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
        : [],
    ),
  );

it.live("turns what someone says into notes and a drawing, and answers beside it", () =>
  withLumkin(
    [
      first(
        "I keep forgetting our trips",
        calling("work__note", {
          name: "Trip list",
          purpose: "One place for every trip.",
          decided: ["It's only for the two of them"],
          questions: ["Should past trips stay?"],
        }),
        calling("work__draw", drawing),
      ),
      then("It's a list for now."),
    ],
    (url) =>
      Effect.gen(function* () {
        const piece = yield* starting("I keep forgetting our trips");
        const done = yield* finished(piece);

        expect(yield* kindOf(piece)).toBe("work");
        expect(done).toMatchObject({
          name: "Trip list",
          purpose: "One place for every trip.",
          decided: ["It's only for the two of them"],
          open: [{ text: "Should past trips stay?" }],
          front: "drawing",
          drawing: { look: "sketch", html: drawing.html },
          said: { text: "I keep forgetting our trips" },
          reply: { text: "It's a list for now." },
          failed: false,
        });
        expect(yield* allPieces()).toMatchObject([
          { id: piece, name: "Trip list", open: "Should past trips stay?", look: "sketch" },
        ]);
        expect((yield* historyOf(piece)).map(({ text }) => text)).toEqual([
          "I keep forgetting our trips",
          "Drew the list",
          "It's a list for now.",
        ]);

        const [{ tools }] = yield* calls(url);

        expect(tools).toContain("work__draw");
        expect(tools).not.toContain("settings__connect");
      }),
  ),
);

it.live("changes only the part of a drawing it's asked to, and brings an earlier one back", () =>
  withLumkin(
    [
      first(
        "Call it Journeys",
        calling("work__change", {
          html: [{ oldText: "Trips", newText: "Journeys" }],
          look: "mockup",
          looks: [{ name: "Warm", css: "h2 { color: var(--warm); }" }],
          changed: ["title"],
          did: "Renamed it",
        }),
        calling("work__change", {
          html: [{ oldText: "Nowhere", newText: "Somewhere" }],
          changed: [],
          did: "Nothing",
        }),
      ),
      first("The warm one", calling("work__change", { keep: "Warm", changed: [], did: "Kept it" })),
      then("Done."),
    ],
    () =>
      Effect.gen(function* () {
        const piece = yield* startPiece();

        yield* record(piece, [
          {
            kind: "drew",
            data: { ...drawing, look: "sketch", shows: "screen" },
          },
        ]);
        yield* say(piece, "Call it Journeys", { spot: { id: "title", words: "Trips" } });
        const renamed = yield* finished(piece);

        expect(renamed.said?.text).toBe("Call it Journeys");
        expect(renamed.drawing).toMatchObject({
          look: "mockup",
          html: '<h2 id="title">Journeys</h2><p id="next">Lisbon</p>',
          changed: ["title"],
          looks: [{ name: "Warm" }],
        });
        expect(yield* results(piece)).toEqual([
          "They can see it now.",
          "The HTML doesn't have this text: Nowhere",
        ]);

        yield* goBack(piece);
        expect((yield* workIn(piece)).drawing).toMatchObject({
          look: "sketch",
          html: drawing.html,
        });

        yield* goBack(piece, renamed.drawing?.version);
        expect((yield* workIn(piece)).drawing?.html).toContain("Journeys");
      }),
  ),
);

it.live("gives something unrelated its own piece, and passes on what belongs to another", () =>
  withLumkin(
    [
      first("Also fix the gate", calling("work__start", { words: "Fix the gate" })),
      first("Fix the gate", calling("work__note", { name: "The gate" })),
      then("Right."),
    ],
    () =>
      Effect.gen(function* () {
        const piece = yield* starting("Also fix the gate");
        const done = yield* finished(piece);
        const gate = done.started?.id ?? "";
        const fixed = yield* finished(gate);

        expect(fixed).toMatchObject({ name: "The gate", said: { text: "Fix the gate" } });
        expect((yield* allPieces()).map(({ name }) => name)).toEqual(["The gate"]);
      }),
  ),
);

it.live("keeps each piece's files to itself, and never runs its code on this computer", () =>
  withLumkin([], () =>
    Effect.gen(function* () {
      const piece = yield* startPiece();
      const workspace = yield* workspaceOf(piece);
      const { folder } = yield* placeOf(piece);
      const outside = join(folder, "..", "secret.txt");

      yield* Effect.promise(async () => {
        await mkdir(folder, { recursive: true });
        await writeFile(outside, "secret");
        await writeFile(join(folder, "inside.txt"), "mine");
        await symlink(outside, join(folder, "link.txt"));
      });
      const reading = (path: string) =>
        readAll(path, { maxBytes: 100 }).pipe(
          Effect.map((bytes) => new TextDecoder().decode(bytes)),
          Effect.catchTag("FileError", () => Effect.succeed("refused")),
        );
      const found = yield* Effect.forEach(
        ["inside.txt", "/work/inside.txt", "../secret.txt", outside, "link.txt"],
        reading,
      ).pipe(Effect.provideService(Environment, workspace));
      const ran = yield* run("echo hello", { timeout: Duration.seconds(5) }).pipe(
        Effect.provideService(Environment, workspace),
        Effect.exit,
      );

      expect(found).toEqual(["mine", "mine", "refused", "refused", "refused"]);
      expect(Exit.isFailure(ran)).toBe(true);
    }),
  ),
);

it.live("hands work over only once it runs", () =>
  withLumkin(
    [
      first(
        "Is it ready",
        calling("work__hand_over", { eye: ["The title"], checked: [], unsure: ["Old phones"] }),
      ),
      then("Not yet."),
    ],
    () =>
      Effect.gen(function* () {
        const piece = yield* starting("Is it ready");

        expect((yield* finished(piece)).handOver).toBeNull();
        expect(yield* results(piece)).toEqual(["Show it working first, with work__run."]);

        yield* record(piece, [
          { kind: "ran", data: { command: "npm test", path: null, output: "ok", did: "Ran it" } },
          { kind: "handed-over", data: { eye: ["The title"], checked: [], unsure: ["Phones"] } },
        ]);
        expect(yield* readPiece(piece)).toMatchObject({
          front: "running",
          ran: { output: "ok" },
          handOver: { unsure: ["Phones"] },
        });
      }),
  ),
);
