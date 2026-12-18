import type { Migration } from "#database/migrator.ts";

export const askResults: Migration = {
  name: "0004_ask_results",
  statements: ["alter table asks add column result text"],
};
