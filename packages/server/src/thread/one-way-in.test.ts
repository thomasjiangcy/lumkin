import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";

const source = fileURLToPath(new URL("..", import.meta.url));

const files = readdirSync(source, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .map((file) => ({ file, text: readFileSync(`${source}/${file}`, "utf8") }));

const filesWith = (words: RegExp, folder = "") =>
  files
    .filter(({ file, text }) => file.startsWith(folder) && words.test(text))
    .map(({ file }) => file)
    .toSorted();

it("lets only the thread's own loop write its events", () => {
  expect(filesWith(/\bappend(?:Event|InTransaction)\(/u)).toEqual([
    "thread/calls.ts",
    "thread/compaction.ts",
    "thread/find-notes.ts",
    "thread/queue.ts",
    "thread/step.ts",
    "thread/stops.ts",
    "thread/tell.ts",
    "thread/untold.ts",
    "thread/worker.ts",
  ]);
  expect(filesWith(/insert into events\b/u)).toEqual(["thread/events.ts"]);
  expect(filesWith(/\bclaimThread\(/u)).toEqual(["thread/stops.ts"]);
});

it("wakes a thread only for the queue, an unfinished turn or a thread it was handed", () => {
  const claims = files.find(({ file }) => file === "thread/claims.ts")?.text ?? "";
  const read = [...claims.matchAll(/\b(?:from|join) ([a-z_]+)/gu)].map(([, table]) => table);

  expect(new Set(read)).toEqual(
    new Set(["claims", "events", "latest", "queue", "ready", "threads"]),
  );
});

it("sends to a chat only what's in events, besides sign-in alerts and instant answers", () => {
  expect(filesWith(/\bchannel\.(?:sendCard|sendFile)\(/u)).toEqual([
    "external/delivery.ts",
    "external/sign-ins.ts",
  ]);
  expect(filesWith(/\bchannel\.reply\(/u)).toEqual(["external/listening.ts"]);
  expect(filesWith(/\.parts\(/u, "external/")).toEqual(["external/next.ts"]);
});
