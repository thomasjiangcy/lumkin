import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";

it("still needs the memory workaround: Node's SQLite ignores its own memory limit", () => {
  using database = new DatabaseSync(":memory:");

  database.exec("pragma hard_heap_limit = 1000000");
  expect(database.prepare("select length(hex(zeroblob(5000000))) as length").get()).toEqual({
    length: 10_000_000,
  });
});

it("still needs its own process to be stopped: Node's SQLite can't be interrupted", () => {
  expect("interrupt" in DatabaseSync.prototype).toBe(false);
});
